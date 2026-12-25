import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type CDPSession, expect, type Page, type Worker } from "playwright/test";

import type { Account } from "./fixtures";
import { microphoneWav } from "./microphone";

// The real extension in a browser of its own. It records a real tab and a microphone that plays a
// known sound. Only two things are stood in for: the click on the toolbar button, which no test can
// make, and the speech model, which Google gives to its own Chrome only (fake-recognizer.js).

type Stack = { webOrigin: string; apiOrigin: string };
type Said = { text: string; startSeconds: number; endSeconds: number };

const extensionRoot = fileURLToPath(new URL("../../../extension/", import.meta.url));

/** Chrome's id for an unpacked extension: a hash of its folder. */
function extensionIdOf(folder: string): string {
  const digest = createHash("sha256").update(folder).digest("hex").slice(0, 32);
  return [...digest].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join("");
}

function buildExtension(folder: string, stack: Stack, said: readonly (readonly Said[])[]): void {
  const build = spawnSync("bun", ["--no-env-file", "run", "./scripts/build.ts"], {
    cwd: extensionRoot,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, JITTLE_LAMP_API_ORIGIN: stack.apiOrigin, JITTLE_LAMP_WEB_ORIGIN: stack.webOrigin, EXTENSION_OUT_DIR: folder },
    encoding: "utf8"
  });
  if (build.status !== 0) throw new Error(`The extension did not build: ${build.stderr}`);
  const recognizer = readFileSync(new URL("./fake-recognizer.js", import.meta.url), "utf8");
  writeFileSync(join(folder, "fake-recognizer.js"), `globalThis.__said = ${JSON.stringify(said)};\n${recognizer}`);
  for (const page of ["offscreen.html", "voice-setup.html"]) {
    const html = readFileSync(join(folder, page), "utf8");
    writeFileSync(join(folder, page), html.replace("<script", '<script src="./fake-recognizer.js"></script>\n    <script'));
  }
}

export type RecorderOptions = {
  folder: string;
  stack: Stack;
  /** What the recognizer hears, in seconds from the moment it starts to listen: one list for each
   * time it does, so the words after a mute are the second list. */
  said: readonly (readonly Said[])[];
  /** False for someone who has never used their voice before. */
  microphoneAllowed: boolean;
};

export class Recorder {
  private constructor(
    readonly context: BrowserContext,
    readonly extensionId: string,
    private readonly worker: Worker
  ) {}

  static async start(options: RecorderOptions): Promise<Recorder> {
    const extension = join(options.folder, "extension");
    const profile = join(options.folder, "profile");
    const sound = join(options.folder, "microphone.wav");
    mkdirSync(join(profile, "Default"), { recursive: true });
    mkdirSync(extension, { recursive: true });
    buildExtension(extension, options.stack, options.said);
    writeFileSync(sound, microphoneWav());
    const extensionId = extensionIdOf(extension);
    if (options.microphoneAllowed) {
      const allowed = { [`chrome-extension://${extensionId}/,*`]: { setting: 1, last_modified: "13370000000000000" } };
      writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({ profile: { content_settings: { exceptions: { media_stream_mic: allowed } } } }));
    }

    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      // The page has the size of its window, as for a person, so it makes room for the side panel.
      viewport: null,
      args: [
        "--window-size=1280,800",
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${sound}`,
        // Answers "Allow" when Chrome asks for the microphone.
        "--auto-accept-camera-and-microphone-capture",
        // Allows recording a tab without a click on the toolbar button.
        `--allowlisted-extension-id=${extensionId}`
      ]
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    return new Recorder(context, extensionId, worker);
  }

  stop(): Promise<void> {
    return this.context.close();
  }

  /** Signs the extension in the way a person does, with the approval page answered by the API. */
  async signIn(account: Account, apiOrigin: string): Promise<void> {
    const flow = (await (await fetch(`${apiOrigin}/extension-auth/flows`, { method: "POST" })).json()) as { deviceCode: string; userCode: string };
    await account.call("POST", "/extension-auth/flows/complete", { userCode: flow.userCode });
    const session = (await (await fetch(`${apiOrigin}/extension-auth/flows/${flow.deviceCode}`)).json()) as { accessToken: string; expiresAt: number };
    await this.worker.evaluate(
      ({ token, origin, expiresAt }) =>
        chrome.storage.local.set({ "jittle-lamp.cloud-auth-session": { token, origin, expiresAt, checkedAt: new Date().toISOString() } }),
      { token: session.accessToken, origin: apiOrigin, expiresAt: Date.now() + 3_600_000 }
    );
  }

  saveSettings(settings: Record<string, unknown>): Promise<void> {
    return this.worker.evaluate((value) => chrome.storage.local.set({ "jittle-lamp.voice-settings": value }), settings);
  }

  readSettings(): Promise<Record<string, unknown> | undefined> {
    return this.worker.evaluate(async () => (await chrome.storage.local.get("jittle-lamp.voice-settings"))["jittle-lamp.voice-settings"] as Record<string, unknown> | undefined);
  }

  /** Whether the side panel shows the live transcript. Playwright does not list side panels. */
  async showsTranscript(page: Page): Promise<boolean> {
    const devTools = await this.context.newCDPSession(page);
    const { targetInfos } = await devTools.send("Target.getTargets");
    return targetInfos.some((target) => target.url === `chrome-extension://${this.extensionId}/voice-panel.html`);
  }

  openExtensionPage(name: "voice-panel.html" | "voice-setup.html"): Promise<Page> {
    return this.context.newPage().then(async (page) => {
      await page.goto(`chrome-extension://${this.extensionId}/${name}`);
      return page;
    });
  }

  /** Opens a page and the recorder bar on it, as the toolbar button does. */
  async openBar(url: string): Promise<{ page: Page; bar: RecorderBar }> {
    const page = await this.context.newPage();
    await page.goto(url);
    await page.bringToFront();
    await this.worker.evaluate(async (address) => {
      const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === address);
      if (!tab?.id) throw new Error(`No tab shows ${address}`);
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      await chrome.tabs.sendMessage(tab.id, { type: "jl/content-toggle-widget" });
    }, page.url());
    return { page, bar: await RecorderBar.on(page) };
  }
}

type DomNode = { nodeId: number; attributes?: string[]; nodeValue?: string; children?: DomNode[]; shadowRoots?: DomNode[] };

/** The bar on the recorded page. Its shadow root is closed, so it is read the way DevTools reads it. */
export class RecorderBar {
  private constructor(
    private readonly page: Page,
    private readonly devTools: CDPSession
  ) {}

  static async on(page: Page): Promise<RecorderBar> {
    const bar = new RecorderBar(page, await page.context().newCDPSession(page));
    await expect.poll(() => bar.read("phase"), { message: "the recorder bar is ready" }).toBe("READY");
    return bar;
  }

  private async find(role: string): Promise<DomNode | null> {
    const { root } = (await this.devTools.send("DOM.getDocument", { depth: -1, pierce: true })) as unknown as { root: DomNode };
    const queue = [root];
    for (let node = queue.shift(); node; node = queue.shift()) {
      const attributes = node.attributes ?? [];
      if (attributes.some((value, index) => index % 2 === 1 && attributes[index - 1] === "data-role" && value === role)) return node;
      queue.push(...(node.shadowRoots ?? []), ...(node.children ?? []));
    }
    return null;
  }

  async attribute(role: string, name: string): Promise<string | null> {
    const attributes = (await this.find(role))?.attributes ?? [];
    const index = attributes.findIndex((value, position) => position % 2 === 0 && value === name);
    return index < 0 ? null : (attributes[index + 1] ?? null);
  }

  /** What a part of the bar says; null when it is not there or hidden. */
  async read(role: string): Promise<string | null> {
    const node = await this.find(role);
    if (!node || (node.attributes ?? []).includes("hidden")) return null;
    const textOf = (candidate: DomNode): string => (candidate.nodeValue ?? "") + (candidate.children ?? []).map(textOf).join("");
    return textOf(node).trim();
  }

  async press(role: string): Promise<void> {
    await expect.poll(() => this.attribute(role, "disabled"), { message: `${role} can be pressed` }).toBeNull();
    const node = await this.find(role);
    if (!node) throw new Error(`The bar has no ${role}`);
    const { model } = (await this.devTools.send("DOM.getBoxModel", { nodeId: node.nodeId })) as { model: { border: number[] } };
    const [left = 0, top = 0, , , right = 0, bottom = 0] = model.border;
    await this.page.mouse.click((left + right) / 2, (top + bottom) / 2);
  }
}
