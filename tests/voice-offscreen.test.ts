import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import {
  createSessionArchive,
  createSessionDraft,
  parseSessionArchiveJson,
  voiceMonitorMessageSchema,
  type OffscreenRequest,
  type OffscreenResponse,
  type SessionArchive,
  type VoiceMonitorMessage,
  voiceArtifactMimeType
} from "@jittle-lamp/shared";

// The offscreen recorder with everything around it replaced: the browser's recorders, the
// microphone, the recognizer, the recovery storage and the servers.

const apiOrigin = "https://jl-api.monthlyparty.com";
const companionOrigin = "http://127.0.0.1:48115";
const capture = { language: "en-US", microphoneId: null };

let send: (request: OffscreenRequest) => Promise<OffscreenResponse>;
let connect: (port: chrome.runtime.Port) => void;
let world: ReturnType<typeof createWorld>;
let sessionCount = 0;
const replacedGlobals = new Map<string, PropertyDescriptor | undefined>();

function replaceGlobal(name: string, value: unknown): void {
  if (!replacedGlobals.has(name)) replacedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

function createWorld() {
  return {
    recorders: [] as FakeMediaRecorder[],
    microphones: [] as FakeStream[],
    openedMicrophoneIds: [] as Array<string | null>,
    microphoneError: null as Error | null,
    voiceRecorderError: null as Error | null,
    level: 0.05,
    stored: new Map<string, unknown>(),
    downloads: [] as string[],
    companionFiles: [] as string[],
    companionRefusesVoice: false,
    isCompanionOnline: true,
    cloudStart: null as { artifacts: Array<{ key: string; kind: string; mimeType: string; bytes: number }>; replaceEvidenceId?: string } | null,
    cloudSessionKeys: null as string[] | null,
    cloudUploads: new Map<string, number>(),
    cloudFails: false,
    recognizers: [] as FakeRecognizer[]
  };
}

class FakeTrack extends EventTarget {
  enabled = true;
  readyState = "live";
  constructor(readonly kind: "audio" | "video") {
    super();
  }
  stop(): void {
    this.readyState = "ended";
  }
  unplug(): void {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
  getSettings() {
    return {};
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks = () => this.tracks;
  getAudioTracks = () => this.tracks.filter((track) => track.kind === "audio");
  getVideoTracks = () => this.tracks.filter((track) => track.kind === "video");
}

class FakeMediaRecorder extends EventTarget {
  static isTypeSupported = () => true;
  state: "inactive" | "recording" | "paused" = "inactive";
  readonly calls: string[] = [];
  readonly mimeType: string;
  timeslice: number | undefined;

  constructor(readonly stream: FakeStream, readonly options: MediaRecorderOptions) {
    super();
    this.mimeType = options.mimeType ?? "";
    world.recorders.push(this);
  }
  get isVoice(): boolean {
    return this.mimeType.startsWith("audio/");
  }
  start(timeslice?: number): void {
    if (this.isVoice && world.voiceRecorderError) throw world.voiceRecorderError;
    this.timeslice = timeslice;
    this.state = "recording";
    this.calls.push("start");
  }
  pause(): void {
    this.state = "paused";
    this.calls.push("pause");
  }
  resume(): void {
    this.state = "recording";
    this.calls.push("resume");
  }
  /** What Chrome does when it cannot encode any more: it tells, hands over what it has, and stops. */
  breakDown(): void {
    this.dispatchEvent(new Event("error"));
    this.stop();
  }
  stop(): void {
    this.state = "inactive";
    this.calls.push("stop");
    queueMicrotask(() => {
      this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob([this.isVoice ? "the voice" : "the video!"]) }));
      this.dispatchEvent(new Event("stop"));
    });
  }
}

class FakeAudioContext {
  destination = {};
  resume = async () => undefined;
  suspend = async () => undefined;
  close = async () => undefined;
  createMediaStreamSource = () => ({ connect: () => undefined, disconnect: () => undefined });
  createMediaStreamDestination = () => ({ channelCount: 2, stream: new FakeStream([new FakeTrack("audio")]) });
  createAnalyser = () => ({
    fftSize: 0,
    getFloatTimeDomainData: (samples: Float32Array) => samples.fill(world.level)
  });
}

class FakeRecognizer {
  static available = async () => "available";
  static install = async () => true;
  processLocally = false;
  onstart: (() => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  start(): void {
    world.recognizers.push(this);
    this.onstart?.();
  }
  stop(): void {
    queueMicrotask(() => this.onend?.());
  }
  onend: (() => void) | null = null;
  abort(): void {}
  say(text: string): void {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] });
  }
}

/** Just enough of IndexedDB for one store of values. */
const fakeIndexedDb = {
  open() {
    const request = { result: null as unknown, onsuccess: null as (() => void) | null, onerror: null, onupgradeneeded: null, error: null };
    request.result = {
      close: () => undefined,
      transaction: () => {
        const transaction = { oncomplete: null as (() => void) | null, onabort: null, onerror: null, error: null, objectStore: () => store };
        const answer = (result: unknown) => {
          queueMicrotask(() => transaction.oncomplete?.());
          return { result, error: null };
        };
        const store = {
          put: (value: unknown, key: string) => answer(world.stored.set(key, value)),
          get: (key: string) => answer(world.stored.get(key)),
          delete: (key: string) => answer(world.stored.delete(key))
        };
        return transaction;
      }
    };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  }
};

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const path = url.replace(apiOrigin, "").replace(companionOrigin, "");
  if (url.startsWith(companionOrigin)) {
    if (!world.isCompanionOnline) throw new Error("offline");
    if (path === "/health") return Response.json({ ok: true, outputDir: "/recordings" });
    const name = path.split("/").pop()!;
    if (name === "voice.webm" && world.companionRefusesVoice) return new Response("unknown file", { status: 404 });
    world.companionFiles.push(name);
    return Response.json({ ok: true });
  }

  if (path === "/evidences/desktop-sessions/sync/start") {
    world.cloudStart = JSON.parse(String(init?.body));
    const keys = world.cloudSessionKeys ?? world.cloudStart!.artifacts.map((artifact) => artifact.key);
    return Response.json({
      evidenceId: "ev_1",
      uploadSessions: keys.map((key) => ({ key, uploadId: `up_${key}`, uploadUrl: `${apiOrigin}/put/${key}`, headers: { "content-type": key === "voice" ? voiceArtifactMimeType : "video/webm" } }))
    });
  }
  if (world.cloudFails) return new Response("down", { status: 503 });
  if (path.startsWith("/put/")) world.cloudUploads.set(path.slice(5), (init?.body as Blob).size);
  return Response.json({ ok: true });
}

beforeAll(async () => {
  const messageListeners: Array<(message: unknown, sender: unknown, respond: (response: OffscreenResponse) => void) => boolean> = [];
  const connectListeners: Array<(port: chrome.runtime.Port) => void> = [];
  replaceGlobal("chrome", {
    runtime: {
      onMessage: { addListener: (listener: (typeof messageListeners)[number]) => messageListeners.push(listener) },
      onConnect: { addListener: (listener: (typeof connectListeners)[number]) => connectListeners.push(listener) },
      sendMessage: async (message: { type: string; filename?: string }) => {
        if (message.type === "jl/download-artifact") world.downloads.push(message.filename!);
        return { ok: true };
      }
    }
  });
  replaceGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async (constraints: MediaStreamConstraints) => {
        if (constraints.video) return new FakeStream([new FakeTrack("video"), new FakeTrack("audio")]);
        if (world.microphoneError) throw world.microphoneError;
        const wanted = (constraints.audio as MediaTrackConstraints).deviceId as { ideal: string } | undefined;
        world.openedMicrophoneIds.push(wanted?.ideal ?? null);
        const stream = new FakeStream([new FakeTrack("audio")]);
        world.microphones.push(stream);
        return stream;
      }
    }
  });
  replaceGlobal("MediaRecorder", FakeMediaRecorder);
  replaceGlobal("AudioContext", FakeAudioContext);
  replaceGlobal("SpeechRecognition", FakeRecognizer);
  replaceGlobal("indexedDB", fakeIndexedDb);
  replaceGlobal("fetch", fakeFetch);
  world = createWorld();

  await import("../apps/extension/src/offscreen");
  send = (request) => new Promise((resolve) => messageListeners[0]!(request, {}, resolve));
  connect = (port) => connectListeners[0]!(port);
});

afterAll(() => {
  for (const [name, descriptor] of replacedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

beforeEach(() => {
  world = createWorld();
});

async function start(voice: typeof capture | null = capture) {
  sessionCount += 1;
  const sessionId = `jl_offscreen${sessionCount}`;
  const response = await send({
    type: "jl/offscreen-start-recording",
    sessionId,
    tabId: 1,
    captureTarget: "tab",
    streamId: "stream",
    ...(voice ? { voice } : {})
  });
  return { sessionId, response };
}

function archiveOf(sessionId: string): SessionArchive {
  const draft = createSessionDraft({ page: { tabId: 1, title: "Shop", url: "https://example.com" } });
  return createSessionArchive({ ...draft, sessionId, artifacts: draft.artifacts.map((artifact) => ({ ...artifact, relativePath: `${sessionId}/${artifact.kind}` })) });
}

async function exportToCloud(sessionId: string): Promise<OffscreenResponse> {
  return send({ type: "jl/offscreen-stop-and-export", sessionId, archive: archiveOf(sessionId), cloudRequired: true, cloudAuthToken: "token" });
}

async function exportLocally(sessionId: string): Promise<OffscreenResponse> {
  return send({ type: "jl/offscreen-stop-and-export", sessionId, archive: archiveOf(sessionId) });
}

async function storedArchive(sessionId: string): Promise<SessionArchive> {
  const stored = world.stored.get(sessionId) as { jsonBlob: Blob };
  return parseSessionArchiveJson(await stored.jsonBlob.text());
}

function recorders(): { video: FakeMediaRecorder; voice: FakeMediaRecorder } {
  return { video: world.recorders.find((recorder) => !recorder.isVoice)!, voice: world.recorders.find((recorder) => recorder.isVoice)! };
}

function watch(): { messages: VoiceMonitorMessage[]; isClosed: () => boolean } {
  const messages: VoiceMonitorMessage[] = [];
  let isClosed = false;
  connect({
    name: "jl/voice-monitor",
    onDisconnect: { addListener: () => undefined },
    postMessage: (message: unknown) => messages.push(voiceMonitorMessageSchema.parse(message)),
    disconnect: () => {
      isClosed = true;
    }
  } as unknown as chrome.runtime.Port);
  return { messages, isClosed: () => isClosed };
}

function lastStatus(messages: VoiceMonitorMessage[]) {
  return messages.findLast((message) => message.type === "status");
}

describe("recording a voice with the screen", () => {
  test("starts, pauses, resumes and stops both together", async () => {
    const { sessionId, response } = await start();
    await send({ type: "jl/offscreen-pause-recording", sessionId });
    await send({ type: "jl/offscreen-resume-recording", sessionId });
    await exportToCloud(sessionId);

    const { video, voice } = recorders();
    expect(response).toEqual({ ok: true });
    expect(voice.calls).toEqual(["start", "pause", "resume", "stop"]);
    expect(voice.calls).toEqual(video.calls);
    expect(voice.options).toEqual({ mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 32_000 });
    // A timeslice would leave the file without its length.
    expect(voice.timeslice).toBeUndefined();
    expect(world.microphones[0]!.tracks[0]!.readyState).toBe("ended");
  });

  test("puts the voice on the video's clock, without the time spent paused", async () => {
    const { sessionId } = await start();
    await Bun.sleep(260);
    await send({ type: "jl/offscreen-pause-recording", sessionId });
    await Bun.sleep(400);
    await send({ type: "jl/offscreen-resume-recording", sessionId });
    await Bun.sleep(150);
    world.cloudFails = true;
    await exportToCloud(sessionId);

    const { voice } = await storedArchive(sessionId);
    expect(voice?.startOffsetMs).toBe(0);
    expect(voice!.durationMs).toBeGreaterThan(380);
    expect(voice!.durationMs).toBeLessThan(600);
    expect(voice!.levels).toHaveLength(Math.ceil(voice!.durationMs / 100));
    expect(voice!.levels[1]).toBeGreaterThan(50);
  });

  test("keeps the file going in silence while muted, and writes nothing down", async () => {
    const { sessionId } = await start();
    const { messages } = watch();
    await Bun.sleep(120);
    await send({ type: "jl/offscreen-mute-microphone", sessionId });

    const track = world.microphones[0]!.tracks[0]!;
    expect(track.enabled).toBeFalse();
    expect(recorders().voice.state).toBe("recording");
    expect(lastStatus(messages)).toMatchObject({ microphone: "muted" });
    expect(world.recognizers).toHaveLength(1);
    // A pause on top does not hide that somebody still has to unmute.
    await send({ type: "jl/offscreen-pause-recording", sessionId });
    expect(lastStatus(messages)).toMatchObject({ microphone: "muted" });
    await send({ type: "jl/offscreen-resume-recording", sessionId });

    await send({ type: "jl/offscreen-turn-on-microphone", sessionId, voice: capture });
    await Bun.sleep(0);
    expect(track.enabled).toBeTrue();
    expect(world.microphones).toHaveLength(1);
    expect(world.recognizers).toHaveLength(2);
    expect(lastStatus(messages)).toMatchObject({ microphone: "on" });
    await send({ type: "jl/offscreen-abort-recording", sessionId });
  });

  test("can begin in the middle", async () => {
    const { sessionId } = await start(null);
    expect(recorders().voice).toBeUndefined();
    await Bun.sleep(200);
    await send({ type: "jl/offscreen-turn-on-microphone", sessionId, voice: capture });
    await Bun.sleep(120);
    world.cloudFails = true;
    await exportToCloud(sessionId);

    const { voice } = await storedArchive(sessionId);
    expect(voice!.startOffsetMs).toBeGreaterThanOrEqual(190);
    expect(voice!.durationMs).toBeLessThan(200);
  });

  test("begins paused when it is turned on during a pause", async () => {
    const { sessionId } = await start(null);
    await send({ type: "jl/offscreen-pause-recording", sessionId });
    await send({ type: "jl/offscreen-turn-on-microphone", sessionId, voice: capture });

    expect(recorders().voice.calls).toEqual(["start", "pause"]);
    await send({ type: "jl/offscreen-abort-recording", sessionId });
  });

  test("records on without the microphone when that fails, and says why", async () => {
    world.microphoneError = new DOMException("", "NotFoundError");
    const { sessionId, response } = await start();
    const { messages } = watch();

    expect(response).toEqual({ ok: true, voiceError: "No microphone was found." });
    expect(lastStatus(messages)).toMatchObject({ microphone: "failed", message: "No microphone was found." });

    const saved = await exportToCloud(sessionId);
    expect(saved).toMatchObject({ ok: true, destination: "cloud", voiceError: "No microphone was found." });
    expect(world.cloudStart!.artifacts.map((artifact) => artifact.key)).toEqual(["recording", "archive"]);
  });

  test("stops and saves as usual after a voice that could not start midway", async () => {
    const { sessionId } = await start(null);
    const { messages } = watch();
    world.voiceRecorderError = new DOMException("", "NotSupportedError");

    const response = await send({ type: "jl/offscreen-turn-on-microphone", sessionId, voice: capture });

    expect(response).toEqual({ ok: true, voiceError: "The microphone did not start." });
    expect(lastStatus(messages)).toMatchObject({ microphone: "failed" });
    expect(world.microphones[0]!.tracks[0]!.readyState).toBe("ended");
    expect(await exportToCloud(sessionId)).toMatchObject({ ok: true, destination: "cloud" });
  });

  test("keeps what was recorded before the voice recorder broke, and lets go of the microphone", async () => {
    const { sessionId } = await start();
    const { messages } = watch();
    await Bun.sleep(150);
    recorders().voice.breakDown();

    expect(lastStatus(messages)).toMatchObject({ microphone: "failed", message: "The voice stopped recording. What you said before is kept." });
    expect(world.microphones[0]!.tracks[0]!.readyState).toBe("ended");
    // It cannot go on in the same file, so it must not look as if it did.
    expect((await send({ type: "jl/offscreen-turn-on-microphone", sessionId, voice: capture })).voiceError).toBe("The voice stopped recording. What you said before is kept.");
    expect(lastStatus(messages)).toMatchObject({ microphone: "failed" });

    await Bun.sleep(250);
    world.cloudFails = true;
    await exportToCloud(sessionId);
    expect((await storedArchive(sessionId)).voice!.durationMs).toBeLessThan(300);
  });

  test("goes on in the same file with another microphone after one was unplugged", async () => {
    const { sessionId } = await start();
    const { messages } = watch();
    world.microphones[0]!.tracks[0]!.unplug();
    expect(lastStatus(messages)).toMatchObject({ microphone: "failed" });
    expect(recorders().voice.state).toBe("recording");

    const response = await send({ type: "jl/offscreen-turn-on-microphone", sessionId, voice: { language: "en-US", microphoneId: "headset" } });

    expect(response).toEqual({ ok: true });
    expect(world.openedMicrophoneIds).toEqual([null, "headset"]);
    expect(world.recorders.filter((recorder) => recorder.isVoice)).toHaveLength(1);
    expect(lastStatus(messages)).toMatchObject({ microphone: "on" });
    await send({ type: "jl/offscreen-abort-recording", sessionId });
  });

  test("reports the voice to a panel that opens midway, and says when it is over", async () => {
    const { sessionId } = await start();
    await Bun.sleep(0);
    world.recognizers[0]!.say("The cart is empty.");
    const { messages, isClosed } = watch();
    await Bun.sleep(150);

    expect(messages[0]).toMatchObject({ type: "status", microphone: "on", transcript: "on", language: "en-US" });
    expect(messages[1]).toMatchObject({ type: "lines", sessionId, lines: [{ text: "The cart is empty." }] });
    expect(messages.some((message) => message.type === "level" && message.level > 50)).toBeTrue();

    await send({ type: "jl/offscreen-stop-recording", sessionId });
    expect(isClosed()).toBeTrue();
  });
});

describe("saving a recording with a voice", () => {
  async function startAndSay(text: string): Promise<string> {
    const { sessionId } = await start();
    await Bun.sleep(0);
    world.recognizers.at(-1)!.say(text);
    return sessionId;
  }

  test("uploads three files, and the archive hides secrets that were said", async () => {
    const sessionId = await startAndSay("The password is hunter2.");
    const seen = new Promise<SessionArchive>((resolve) => {
      const put = world.stored.set.bind(world.stored);
      world.stored.set = (key, value) => {
        void (value as { jsonBlob: Blob }).jsonBlob.text().then((text) => resolve(parseSessionArchiveJson(text)));
        return put(key, value);
      };
    });
    const response = await exportToCloud(sessionId);

    expect(response).toMatchObject({ ok: true, destination: "cloud" });
    expect(world.cloudStart!.artifacts.map(({ key, kind, mimeType }) => ({ key, kind, mimeType }))).toEqual([
      { key: "recording", kind: "recording", mimeType: "video/webm" },
      { key: "archive", kind: "network-log", mimeType: "application/json" },
      { key: "voice", kind: "attachment", mimeType: voiceArtifactMimeType }
    ]);
    expect(world.cloudUploads.get("voice")).toBe("the voice".length);
    const { voice } = await seen;
    expect(voice).toMatchObject({ mimeType: "audio/webm", bytes: "the voice".length, language: "en-US" });
    expect(voice!.lines[0]!.text).not.toContain("hunter2");
    // Nothing is left behind after a successful upload.
    expect(world.stored.size).toBe(0);
  });

  test("asks for two files without a voice", async () => {
    const { sessionId } = await start(null);
    await exportToCloud(sessionId);

    expect(world.cloudStart!.artifacts.map((artifact) => artifact.key)).toEqual(["recording", "archive"]);
  });

  test.each([[["recording", "archive"]], [["recording", "archive", "archive"]]])("does not call it saved when the server only takes %p", async (keys) => {
    world.cloudSessionKeys = keys;
    const sessionId = await startAndSay("Hello.");
    const response = await exportToCloud(sessionId);

    expect(response.ok).toBeFalse();
    expect((world.stored.get(sessionId) as { voiceBlob?: Blob }).voiceBlob).toBeInstanceOf(Blob);
  });

  test("keeps the voice for a retry", async () => {
    world.cloudFails = true;
    const sessionId = await startAndSay("Hello.");
    expect((await exportToCloud(sessionId)).ok).toBeFalse();

    world.cloudFails = false;
    const retried = await send({ type: "jl/offscreen-retry-cloud-upload", sessionId, cloudAuthToken: "token" });

    expect(retried).toMatchObject({ ok: true, destination: "cloud" });
    expect(world.cloudStart).toMatchObject({ replaceEvidenceId: "ev_1" });
    expect(world.cloudUploads.get("voice")).toBe("the voice".length);
  });

  test("still says why the voice is missing after a retry or a local save", async () => {
    world.microphoneError = new DOMException("", "NotFoundError");
    world.cloudFails = true;
    const { sessionId } = await start();
    await exportToCloud(sessionId);
    expect((await send({ type: "jl/offscreen-save-local", sessionId })).voiceError).toBe("No microphone was found.");

    const again = await start();
    await exportToCloud(again.sessionId);
    world.cloudFails = false;
    expect(await send({ type: "jl/offscreen-retry-cloud-upload", sessionId: again.sessionId, cloudAuthToken: "token" })).toMatchObject({ ok: true, voiceError: "No microphone was found." });
  });

  test("gives the desktop app all three files, the voice first", async () => {
    const sessionId = await startAndSay("Hello.");
    const response = await exportLocally(sessionId);

    expect(response).toMatchObject({ ok: true, destination: "companion" });
    expect(world.companionFiles[0]).toBe("voice.webm");
    expect([...world.companionFiles].sort()).toEqual(["recording.webm", "session.archive.json", "voice.webm"]);
  });

  test("downloads everything when the desktop app does not know voices yet", async () => {
    world.companionRefusesVoice = true;
    const sessionId = await startAndSay("Hello.");
    const response = await exportLocally(sessionId);

    expect(response).toMatchObject({ ok: true, destination: "downloads" });
    expect(world.companionFiles).toEqual([]);
    expect(world.downloads).toEqual([`${sessionId}/recording.webm`, `${sessionId}/session.archive.json`, `${sessionId}/voice.webm`]);
  });

  test("reads a recording kept by a version without voices", async () => {
    const sessionId = "jl_oldrecord1";
    world.stored.set(sessionId, {
      sessionId,
      recordingBlob: new Blob(["video"]),
      jsonBlob: new Blob([JSON.stringify(archiveOf(sessionId))])
    });
    await start(null).then(({ sessionId: other }) => send({ type: "jl/offscreen-abort-recording", sessionId: other }));
    const response = await send({ type: "jl/offscreen-save-local", sessionId });

    expect(response).toMatchObject({ ok: true, destination: "downloads" });
    expect(world.downloads).toHaveLength(2);
  });
});
