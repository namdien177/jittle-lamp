import { readFileSync } from "node:fs";
import { type SessionArchive, sessionArchiveSchema, type sessionArchiveV5Schema } from "@jittle-lamp/shared";
import { chromium, type Page, type Response } from "playwright";
import type { z } from "zod";

// Records the class app the way the agent guide asks an agent to: every action, request and log on
// the video's clock, a step for each thing checked, and notes with what the recording cannot show.

// What a recorder has to write; the schema fills in the rest.
type Written = z.input<typeof sessionArchiveV5Schema>;
type Sections = { [Name in keyof Written["sections"]]-?: NonNullable<Written["sections"][Name]> };
type Step = Extract<NonNullable<Written["annotations"]>[number], { kind: "step" }>;

/** Ids of the events and steps the tests look for. */
export const RECORDED = {
  loadRequest: "net-load",
  failedSave: "net-save-1",
  savedClass: "net-save-2",
  failedSaveLog: "log-failed",
  clickSave: "act-save-1",
  stepWithoutCapacity: "without-capacity",
  stepWithCapacity: "with-capacity"
} as const;

const SETTLE_MS = 2000;
const now = (): string => new Date().toISOString();

export async function recordClassApp(origin: string, videoDir: string): Promise<{ archive: SessionArchive; video: Buffer }> {
  const browser = await chromium.launch();
  const size = { width: 1280, height: 720 };
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: videoDir, size } });
  const page = await context.newPage();
  const startedAt = Date.now();
  const at = (moment: number): string => new Date(moment).toISOString();

  const actions: Sections["actions"] = [
    { id: "act-start", seq: 1, at: at(startedAt), payload: { kind: "lifecycle", phase: "recording", detail: "Recording started" } }
  ];
  const network: Sections["network"] = [];
  const logs: Sections["console"] = [];
  const steps: Step[] = [];
  let seq = 1;
  let stepId: string = RECORDED.stepWithoutCapacity;
  const nextSeq = (): number => {
    seq += 1;
    return seq;
  };

  const readRequest = async (response: Response, id: string): Promise<Sections["network"][number]> => {
    const request = response.request();
    await response.finished();
    const { startTime, responseEnd } = request.timing();
    const headers = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, value }));
    const jsonBody = (value: string) => ({ disposition: "captured" as const, encoding: "utf8" as const, mimeType: "application/json", value });
    const sent = request.postData();
    return {
      id,
      seq: nextSeq(),
      at: at(startTime),
      tags: [`step:${stepId}`],
      subtype: "fetch",
      payload: {
        kind: "network",
        method: request.method(),
        url: request.url(),
        status: response.status(),
        durationMs: Math.max(0, Math.round(responseEnd)),
        request: { headers: headers(request.headers()), ...(sent ? { body: jsonBody(sent) } : {}) },
        response: { headers: headers(response.headers()), body: jsonBody(await response.text()) }
      }
    };
  };

  page.on("console", (message) => {
    const level = message.type() === "error" ? "error" : "info";
    if (message.text().startsWith("Failed to load resource")) return;
    logs.push({ id: level === "error" ? RECORDED.failedSaveLog : `log-${logs.length + 1}`, seq: nextSeq(), at: now(), tags: [`step:${stepId}`], payload: { kind: "console", level, message: message.text() } });
  });

  const act = (id: string, payload: Sections["actions"][number]["payload"]): void => {
    actions.push({ id, seq: nextSeq(), at: now(), tags: [`step:${stepId}`], payload });
  };
  const type = async (field: string, value: string): Promise<void> => {
    act(`act-type-${field.toLowerCase()}`, { kind: "interaction", type: "input", selector: `input[name=${field.toLowerCase()}]`, valueLength: value.length, redacted: true, target: { tagName: "input", textPreview: field } });
    await page.getByLabel(field).pressSequentially(value, { delay: 60 });
  };
  const save = async (actionId: string, requestId: string): Promise<void> => {
    act(actionId, { kind: "interaction", type: "click", selector: "button[type=submit]", target: { tagName: "button", role: "button", textPreview: "Save" } });
    const answered = page.waitForResponse((response) => response.request().method() === "POST");
    await page.getByRole("button", { name: "Save" }).click();
    network.push(await readRequest(await answered, requestId));
  };
  const step = async (input: Pick<Step, "stepId" | "label" | "status" | "detail">, run: (page: Page) => Promise<void>): Promise<void> => {
    stepId = input.stepId;
    const stepStart = Date.now();
    await run(page);
    await page.waitForTimeout(SETTLE_MS);
    steps.push({ id: `step-${steps.length + 1}`, kind: "step", ordinal: steps.length + 1, type: "assert", startedAt: at(stepStart), endedAt: now(), videoOffsetMs: stepStart - startedAt, ...input });
  };

  await step(
    { stepId: RECORDED.stepWithoutCapacity, label: "Save a class without a capacity", status: "failed", detail: "Expected a message asking for the capacity. Saw a server error and no message." },
    async () => {
      const loaded = page.waitForResponse(`${origin}/classes`);
      act("act-open", { kind: "interaction", type: "navigation", url: `${origin}/`, title: "New class" });
      await page.goto(origin);
      network.push(await readRequest(await loaded, RECORDED.loadRequest));
      await page.waitForTimeout(SETTLE_MS);
      await type("Name", "Tulip");
      await save(RECORDED.clickSave, RECORDED.failedSave);
    }
  );
  await step({ stepId: RECORDED.stepWithCapacity, label: "Save the class with a capacity", status: "passed", detail: "The class was saved." }, async () => {
    await type("Capacity", "12");
    await save("act-save-2", RECORDED.savedClass);
  });

  const endedAt = Date.now();
  await context.close();
  const video = readFileSync(await page.video()!.path());
  await browser.close();

  const archive = sessionArchiveSchema.parse({
    schemaVersion: 5,
    sessionId: "class-app-sample",
    name: "Saving a class without a capacity fails",
    createdAt: at(startedAt),
    updatedAt: at(endedAt),
    phase: "ready",
    page: { url: `${origin}/`, title: "New class" },
    recorder: { kind: "e2e-runner", runner: { name: "e2e-agent", version: "1.0.0" }, testRun: { environment: "local" } },
    summary: { videoDurationMs: endedAt - startedAt, actionCount: actions.length - 1, requestCount: network.length },
    artifacts: [
      { kind: "recording.webm", relativePath: "recording.webm", mimeType: "video/webm" },
      { kind: "session.archive.json", relativePath: "session.archive.json", mimeType: "application/json" }
    ],
    sections: { actions, network, console: logs },
    annotations: steps,
    notes: ["Environment: local, build 4f2a91c, role: centre admin.", "Not checked: editing an existing class."]
  });
  return { archive, video };
}
