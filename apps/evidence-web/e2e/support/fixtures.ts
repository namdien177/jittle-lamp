import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { SessionArchive } from "@jittle-lamp/shared";
import { type BrowserContext, expect, type Page, test as base } from "playwright/test";

import { Agent } from "./agent";
import { sampleArchive } from "./evidence";

type Stack = { webOrigin: string; apiOrigin: string };

const stackDir = (): string => process.env.JL_E2E_STACK_DIR ?? "";

async function startStack(databasePath: string): Promise<{ stack: Stack; server: ChildProcess }> {
  const server = spawn("bun", ["--no-env-file", fileURLToPath(new URL("../stack/server.ts", import.meta.url)), stackDir(), databasePath], {
    stdio: ["ignore", "pipe", "inherit"]
  });
  const stack = await new Promise<Stack>((resolve, reject) => {
    server.once("exit", (code) => reject(new Error(`The stack stopped with code ${code}`)));
    server.stdout.on("data", (chunk: Buffer) => {
      const ready = /^READY (.+)$/m.exec(chunk.toString())?.[1];
      if (ready) resolve(JSON.parse(ready) as Stack);
    });
  });
  return { stack, server };
}

/** Someone signed in, acting through the API to set up what a test starts from. */
export class Account {
  private constructor(
    private readonly apiOrigin: string,
    private readonly headers: Record<string, string>,
    readonly orgId: string
  ) {}

  static async signIn(apiOrigin: string): Promise<Account> {
    const token = parseEnv(readFileSync(join(stackDir(), "auth.env"), "utf8")).JITTLE_LAMP_DEV_AUTH_TOKEN;
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const response = await fetch(`${apiOrigin}/protected/me`, { headers });
    const me = (await response.json()) as { activeOrgId?: string };
    if (!me.activeOrgId) throw new Error(`No organisation for the signed-in person: ${JSON.stringify(me)}`);
    return new Account(apiOrigin, headers, me.activeOrgId);
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.apiOrigin}${path}`, { method, headers: this.headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text}`);
    return JSON.parse(text) as T;
  }

  async createAiToken(access: "debug" | "mcp"): Promise<string> {
    const { token } = await this.call<{ token: string }>("POST", "/ai/access-tokens", { label: `E2E ${access}`, access, permanent: true });
    return token;
  }

  async createTag(name: string): Promise<string> {
    const { tag } = await this.call<{ tag: { id: string } }>("POST", "/evidences/tags", { orgId: this.orgId, name, color: "#e5484d" });
    return tag.id;
  }
}

type Uploaded = { id: string; path: string; archive: SessionArchive };

type Fixtures = {
  stack: Stack;
  account: Account;
  agent: Agent;
  /** Uploads the sample recording, with any changes a test needs. */
  addRecording: (changes?: Partial<SessionArchive>) => Promise<Uploaded>;
  /** A browser for someone without an account: nothing it sends says who is asking. */
  visitor: Page;
};

/** Fails the test on anything a person would not see but a developer should. */
function watchForErrors(context: BrowserContext, stack: Stack): string[] {
  const errors: string[] = [];
  context.on("weberror", (error) => errors.push(`Uncaught in the page: ${error.error().message}`));
  context.on("response", (response) => {
    const isOurs = response.url().startsWith(stack.apiOrigin) || response.url().startsWith(stack.webOrigin);
    if (isOurs && response.status() >= 500) errors.push(`${response.request().method()} ${response.url()} answered ${response.status()}`);
  });
  return errors;
}

export const test = base.extend<Fixtures>({
  stack: async ({}, use, testInfo) => {
    const { stack, server } = await startStack(testInfo.outputPath("data.db"));
    await use(stack);
    server.removeAllListeners("exit");
    server.kill();
  },
  baseURL: async ({ stack }, use) => use(stack.webOrigin),
  context: async ({ context, stack }, use) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: stack.webOrigin });
    const errors = watchForErrors(context, stack);
    await use(context);
    expect(errors).toEqual([]);
  },
  account: async ({ stack }, use) => use(await Account.signIn(stack.apiOrigin)),
  agent: async ({ stack, account }, use) => use(await Agent.readGuide(`${stack.webOrigin}/llms.txt`, await account.createAiToken("mcp"))),
  addRecording: async ({ agent, account }, use) => {
    await use(async (changes) => {
      const archive = sampleArchive(changes);
      const { evidence } = await agent.upload(archive, account.orgId);
      return { id: evidence.id, path: `/evidence/${evidence.id}`, archive };
    });
  },
  visitor: async ({ browser, stack }, use) => {
    const context = await browser.newContext({ baseURL: stack.webOrigin });
    // The test build signs everyone in; a visitor is someone whose requests carry no sign-in.
    await context.route("**/*", (route) => {
      const { authorization: _signIn, ...headers } = route.request().headers();
      return route.continue({ headers });
    });
    const errors = watchForErrors(context, stack);
    await use(await context.newPage());
    expect(errors).toEqual([]);
    await context.close();
  }
});

export const readClipboard = (page: Page): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

export { expect };
