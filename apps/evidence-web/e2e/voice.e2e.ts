import { startClassApp } from "./support/class-app";
import { type Account, expect, test as base } from "./support/fixtures";
import { MICROPHONE_LOOP_SECONDS } from "./support/microphone";
import { Recorder, type RecorderOptions } from "./support/recorder";
import { Viewer } from "./support/viewer";

// People telling what they see while they record it, from the recorder bar to whoever watches.

const FIRST_WORDS = "Now I save the class without a capacity";
const LATER_WORDS = "and the page only says that something went wrong";

const test = base.extend<{
  classApp: string;
  startRecorder: (options: Pick<RecorderOptions, "said" | "microphoneAllowed">) => Promise<Recorder>;
}>({
  classApp: async ({}, use) => {
    const app = await startClassApp();
    await use(app.origin);
    await app.stop();
  },
  startRecorder: async ({ stack }, use, testInfo) => {
    const recorders: Recorder[] = [];
    await use(async (options) => {
      const recorder = await Recorder.start({ ...options, stack, folder: testInfo.outputPath("recorder") });
      recorders.push(recorder);
      return recorder;
    });
    for (const recorder of recorders) await recorder.stop();
  }
});

test.slow();

/** Records the class app with a voice that is muted for a while, and returns the recording's address. */
async function recordWithVoice(recorder: Recorder, account: Account, apiOrigin: string, classApp: string): Promise<string> {
  await recorder.signIn(account, apiOrigin);
  await recorder.saveSettings({ enabled: false, language: "en-US", microphoneId: null, opensTranscript: true });
  const { page, bar } = await recorder.openBar(`${classApp}/`);

  await expect.poll(() => bar.attribute("voice", "aria-pressed")).toBe("false");
  await bar.press("voice");
  await expect.poll(() => bar.attribute("voice", "aria-pressed")).toBe("true");
  await bar.press("start");
  await expect.poll(() => bar.read("phase"), { timeout: 15_000 }).toBe("RECORDING");
  // The live transcript opens beside the page by itself, and the page has made room before the video begins.
  expect(await recorder.showsTranscript(page)).toBe(true);
  const widthAtStart = await page.evaluate(() => window.innerWidth);
  expect(widthAtStart).toBeLessThan(1_000);

  await page.getByLabel("Name").fill("Tulip");
  await page.waitForTimeout(2_000);
  expect(await page.evaluate(() => window.innerWidth)).toBe(widthAtStart);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Something went wrong");
  await bar.press("voice");
  await expect.poll(() => bar.attribute("voice", "aria-pressed")).toBe("false");
  await page.waitForTimeout(2_500);
  await bar.press("voice");
  await expect.poll(() => bar.attribute("voice", "aria-pressed")).toBe("true");
  await page.waitForTimeout(4_000);

  await bar.press("stop");
  // On a busy machine the recorder alone may take 14 seconds to find a picture for the thumbnail.
  await expect.poll(() => bar.read("phase"), { timeout: 45_000 }).toBe("Saved to cloud");
  return (await bar.attribute("copy", "data-cloud-url")) ?? "";
}

const said: RecorderOptions["said"] = [
  [{ text: FIRST_WORDS, startSeconds: 0.5, endSeconds: 2.5 }],
  [{ text: LATER_WORDS, startSeconds: 0.5, endSeconds: 3 }]
];

/** How loud a file on the page is, ten times a second. */
async function readLoudness(viewer: Viewer, kind: "audio" | "video"): Promise<number[]> {
  return viewer.page.locator(kind).evaluate(async (element: HTMLMediaElement) => {
    const bytes = await (await fetch(element.currentSrc)).arrayBuffer();
    const sound = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes);
    const samples = sound.getChannelData(0);
    const size = sound.sampleRate / 10;
    return Array.from({ length: Math.floor(samples.length / size) }, (_, bucket) => {
      let sum = 0;
      for (let index = 0; index < size; index += 1) sum += samples[Math.floor(bucket * size) + index]! ** 2;
      return Math.sqrt(sum / size);
    });
  });
}

test("a bug told out loud reaches the next person as sound, subtitles and lines between the events", async ({ page, account, agent, stack, classApp, startRecorder }, testInfo) => {
  const recorder = await startRecorder({ said, microphoneAllowed: true });
  const address = await recordWithVoice(recorder, account, stack.apiOrigin, classApp);
  const viewer = await Viewer.open(page, address);
  // The words sit where they were said: before the click they announced, and after its answer.
  const rows = await viewer.rows.allInnerTexts();
  const indexOf = (text: string): number => rows.findIndex((row) => row.includes(text));
  expect(indexOf(FIRST_WORDS)).toBeGreaterThanOrEqual(0);
  expect(indexOf(FIRST_WORDS)).toBeLessThan(indexOf("Save"));
  expect(indexOf(LATER_WORDS)).toBeGreaterThan(indexOf("Could not save class"));

  // Going to a line shows its subtitle and plays the voice from there, in step with the video.
  const caption = page.locator(".jl-vm-caption");
  await viewer.row(new RegExp(LATER_WORDS)).click();
  await expect(caption).toHaveText(LATER_WORDS);
  await page.getByRole("tab", { name: "Transcript" }).click();
  await page.getByRole("button", { name: new RegExp(FIRST_WORDS) }).click();
  await expect(caption).toHaveText(FIRST_WORDS);
  await page.keyboard.press("Space");
  const distance = () =>
    page.evaluate(() => {
      const [audio, video] = [document.querySelector("audio")!, document.querySelector("video")!];
      return audio.paused ? 99 : Math.abs(audio.currentTime - video.currentTime);
    });
  await expect.poll(distance, { message: "the voice plays with the video" }).toBeLessThan(0.15);

  // Without the voice the video plays on; its words stay readable until subtitles go too.
  await page.keyboard.press("v");
  await expect.poll(() => page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(true);
  expect(await viewer.video.evaluate((video: HTMLVideoElement) => [video.paused, video.muted])).toEqual([false, false]);
  await page.keyboard.press("k");
  await page.getByRole("button", { name: new RegExp(FIRST_WORDS) }).click();
  await expect(caption).toBeVisible();
  await page.keyboard.press("t");
  await expect(caption).toHaveCount(0);

  // The microphone was recorded apart from the video, and not at all while it was muted.
  await page.keyboard.press("v");
  const voice = await readLoudness(viewer, "audio");
  expect(Math.max(...voice)).toBeGreaterThan(0.02);
  expect(Math.max(...(await readLoudness(viewer, "video")))).toBeLessThan(0.002);
  const longestSilence = voice.reduce((longest, level) => (level < 0.002 ? { now: longest.now + 1, max: Math.max(longest.max, longest.now + 1) } : { now: 0, max: longest.max }), { now: 0, max: 0 }).max;
  expect(longestSilence).toBeGreaterThan(20);

  // An agent reads the same words at the same moments.
  const { recording, artifacts } = await agent.ask("GET", `/ai/evidences/${new URL(address).pathname.split("/").at(-1)}/debug`);
  expect(recording.voice.language).toBe("en-US");
  expect(recording.voice.lines.map((line: { text: string }) => line.text)).toEqual([FIRST_WORDS, LATER_WORDS]);
  expect(artifacts.map((artifact: { role: string }) => artifact.role).sort()).toEqual(["recording", "session_archive", "voice"]);

  // The ZIP carries all of it to someone without an account.
  const zipPath = testInfo.outputPath("told.zip");
  await viewer.downloadZip(zipPath);
  await page.goto("/quick-view");
  await page.locator("input[type=file]").first().setInputFiles(zipPath);
  await viewer.ready();
  await page.getByRole("tab", { name: "Transcript" }).click();
  await expect(page.getByRole("button", { name: new RegExp(LATER_WORDS) })).toBeVisible();
  expect(Math.max(...(await readLoudness(viewer, "audio")))).toBeGreaterThan(0.02);
});

test("someone with a shared link hears the voice too", async ({ visitor, account, stack, classApp, startRecorder }) => {
  const recorder = await startRecorder({ said, microphoneAllowed: true });
  const address = await recordWithVoice(recorder, account, stack.apiOrigin, classApp);
  const evidenceId = new URL(address).pathname.split("/").at(-1);
  const password = "a password for this test";
  const { shareLink } = await account.call<{ shareLink: { slug: string } }>("POST", `/evidences/${evidenceId}/share-links`, { scope: "public", password, expiresInMs: 3_600_000 });

  await visitor.goto(`/share/${shareLink.slug}`);
  await visitor.getByLabel("Password").fill(password);
  await visitor.keyboard.press("Enter");
  const shared = new Viewer(visitor);
  await shared.ready();
  await visitor.keyboard.press("Space");
  await expect.poll(() => visitor.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(0.5);
});

test("the first time, one window allows the microphone and shows your own words", async ({ startRecorder }) => {
  const recorder = await startRecorder({ said: [[{ text: "Hello can you hear me", startSeconds: 0.3, endSeconds: 1.5 }]], microphoneAllowed: false });
  const setup = await recorder.openExtensionPage("voice-setup.html");
  await expect(setup.getByRole("button", { name: "Done" })).toBeDisabled();
  await setup.getByRole("button", { name: /allow/i }).click();
  await expect(setup.getByLabel("Microphone")).toBeVisible();
  // The browser's own language is offered first.
  await expect(setup.getByLabel("Choose the language you speak").getByRole("option", { selected: true })).toHaveText("English");
  await expect(setup.getByRole("log")).toContainText("Hello can you hear me", { timeout: MICROPHONE_LOOP_SECONDS * 2_000 });
  expect(await recorder.readSettings()).toBeUndefined();

  const closed = setup.waitForEvent("close");
  await setup.getByRole("button", { name: "Done" }).click();
  await closed;
  expect(await recorder.readSettings()).toMatchObject({ enabled: true, language: "en-US" });
});
