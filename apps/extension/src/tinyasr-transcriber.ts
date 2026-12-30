import {
  hasCachedTinyAsrFiles,
  joinTinyAsrWords,
  requiredTinyAsrFilesForLanguage,
  tinyAsrBcp47ForLang,
  tinyAsrModelIdForLang,
  tinyAsrWordsToVoiceLines,
  type TinyAsrSessionEvent,
  type TinyAsrWord,
  type VoiceLine
} from "@jittle-lamp/shared";

import { createSilentAudioContext } from "./level-reader";
import type { TranscriptState } from "./speech-transcriber";

type Speech = Readonly<{ track: MediaStreamTrack; language: string | null }>;

export type LiveTranscriber = {
  readonly lines: readonly VoiceLine[];
  readonly model: string | null;
  readonly resolvedLanguage: string | null;
  listen: (speech: Speech) => void;
  rest: () => void;
  finish: () => Promise<void>;
};

type TinyAsrTranscriberOptions = Readonly<{
  sessionId: string;
  elapsedMs: () => number;
  onHeard: (lines: VoiceLine[], interim: string) => void;
  onReplace?: (lines: VoiceLine[], interim: string) => void;
  onState: (state: TranscriptState) => void;
  modelBaseUrl?: string;
}>;

type WorkerIncoming =
  | { type: "download-progress"; requestId: number; percent: number | null; detail: string }
  | { type: "downloaded"; requestId: number }
  | { type: "download-error"; requestId: number; message: string }
  | { type: "state"; runId: number; status: "downloading" | "ready" | "error"; detail: string | null }
  | { type: "events"; runId: number; reset: boolean; detectedLang: string; events: TinyAsrSessionEvent[] }
  | { type: "finished"; runId: number; detectedLang: string; events: TinyAsrSessionEvent[] };

type ActiveCapture = {
  runId: number;
  language: string;
  startedAtMs: number;
  /** Number of committed lines in `allLines` before this run started (for reset/replace). */
  baseLineCount: number;
  detectedLang: string | null;
  context: AudioContext | null;
  source: MediaStreamAudioSourceNode | null;
  worklet: AudioWorkletNode | null;
  mutedGain: GainNode | null;
  closed: boolean;
  finishResolve: () => void;
};

const FINISH_TIMEOUT_MS = 6_000;
const WORKLET_PROCESSOR_NAME = "jl-pcm-capture";
const LAST_DETECTED_LANG_KEY = "jittle-lamp.tinyasr-last-lang";

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

export function readTinyAsrStarterLanguage(): string {
  try {
    const saved = globalThis.localStorage?.getItem(LAST_DETECTED_LANG_KEY);
    if (saved) return saved;
  } catch {
    // Storage unavailable in restricted contexts.
  }
  const preferred = globalThis.navigator?.languages?.[0] ?? globalThis.navigator?.language;
  return preferred || "en-US";
}

function saveTinyAsrLastDetectedLanguage(lang: string): void {
  if (!lang) return;
  try {
    globalThis.localStorage?.setItem(LAST_DETECTED_LANG_KEY, lang);
  } catch {
    // Ignore storage write errors.
  }
}

function extensionUrl(path: string): string {
  if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(path);
  }
  return new URL(path, globalThis.location.href).toString();
}

function getTinyAsrWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(extensionUrl("tinyasr-worker.js"), { type: "module" });
  }
  return sharedWorker;
}

export function canUseTinyAsrInExtension(): boolean {
  // Respect Playwright's fake speech recognizer injection during synthetic voice tests.
  if (typeof (globalThis as { __said?: unknown }).__said !== "undefined") return false;
  return (
    typeof WebAssembly !== "undefined" &&
    typeof Worker !== "undefined" &&
    typeof AudioWorkletNode !== "undefined"
  );
}

export async function isTinyAsrLanguageReady(
  language: string,
  modelBaseUrl?: string
): Promise<boolean> {
  const starter = readTinyAsrStarterLanguage();
  const files = requiredTinyAsrFilesForLanguage(language, starter);
  return hasCachedTinyAsrFiles(files, modelBaseUrl);
}

export async function downloadTinyAsrLanguage(
  language: string,
  options: {
    modelBaseUrl?: string;
    onProgress?: (percent: number | null, detail: string) => void;
  } = {}
): Promise<void> {
  const worker = getTinyAsrWorker();
  const requestId = nextRequestId;
  nextRequestId += 1;

  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };

    const onError = (event: ErrorEvent): void => {
      cleanup();
      reject(new Error(event.message || "TinyASR worker failed during download."));
    };

    const onMessage = (event: MessageEvent<WorkerIncoming>): void => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === "download-progress" && msg.requestId === requestId) {
        options.onProgress?.(msg.percent, msg.detail);
        return;
      }
      if (msg.type === "downloaded" && msg.requestId === requestId) {
        cleanup();
        resolve();
        return;
      }
      if (msg.type === "download-error" && msg.requestId === requestId) {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({
      type: "download",
      requestId,
      language,
      starterLanguage: readTinyAsrStarterLanguage(),
      ...(options.modelBaseUrl ? { modelBaseUrl: options.modelBaseUrl } : {})
    });
  });
}

/**
 * Streams live microphone PCM into embedded TinyASR WASM during recording, emitting interim
 * words live and running TinyASR's full-context second pass when paused, muted, or stopped.
 */
export class TinyAsrLiveTranscriber implements LiveTranscriber {
  private readonly allLines: VoiceLine[] = [];
  private readonly worker: Worker;
  private readonly onWorkerMessage: (event: MessageEvent<WorkerIncoming>) => void;
  private readonly onWorkerError: (event: ErrorEvent) => void;
  private speech: Speech | null = null;
  private active: ActiveCapture | null = null;
  private finishing: ActiveCapture | null = null;
  private lastFinish: Promise<void> = Promise.resolve();
  private lastDetectedLang: string | null = null;
  private usedLangs = new Set<string>();
  private lastInterim = "";

  constructor(private readonly options: TinyAsrTranscriberOptions) {
    this.worker = getTinyAsrWorker();
    this.onWorkerMessage = (event) => this.handleWorkerMessage(event.data);
    this.onWorkerError = (event) => {
      this.options.onState({
        transcript: "unavailable",
        message: event.message || "TinyASR stopped working, but your voice is still recorded."
      });
    };
    this.worker.addEventListener("message", this.onWorkerMessage);
    this.worker.addEventListener("error", this.onWorkerError);
  }

  get lines(): readonly VoiceLine[] {
    return this.allLines;
  }

  get model(): string | null {
    if (this.usedLangs.size > 1) return "tinyasr/en-vi";
    if (this.lastDetectedLang) return tinyAsrModelIdForLang(this.lastDetectedLang);
    return null;
  }

  get resolvedLanguage(): string | null {
    if (this.usedLangs.size > 1) return "mul";
    if (this.lastDetectedLang) return tinyAsrBcp47ForLang(this.lastDetectedLang);
    return null;
  }

  listen(speech: Speech): void {
    if (this.speech?.track === speech.track && this.speech.language === speech.language) return;
    this.rest();
    this.speech = speech;
    if (speech.language === null) {
      this.options.onState({ transcript: "off", message: "No transcript, as chosen in the voice setup." });
      return;
    }
    void this.startCapture(speech.track, speech.language);
  }

  rest(): void {
    this.speech = null;
    const run = this.active;
    if (!run) return;
    this.active = null;
    this.teardownAudio(run);
    this.finishing = run;
    this.lastFinish = this.awaitFinalPass(run);
  }

  async finish(): Promise<void> {
    this.rest();
    await this.lastFinish;
    this.worker.removeEventListener("message", this.onWorkerMessage);
    this.worker.removeEventListener("error", this.onWorkerError);
  }

  private async startCapture(track: MediaStreamTrack, language: string): Promise<void> {
    const runId = nextRequestId;
    nextRequestId += 1;

    const run: ActiveCapture = {
      runId,
      language,
      startedAtMs: this.options.elapsedMs(),
      baseLineCount: this.allLines.length,
      detectedLang: null,
      context: null,
      source: null,
      worklet: null,
      mutedGain: null,
      closed: false,
      finishResolve: () => undefined
    };
    this.active = run;

    try {
      // Wait for any previous run's second-pass lines before anchoring baseLineCount.
      await this.lastFinish;
      if (run.closed || this.active !== run) return;
      run.baseLineCount = this.allLines.length;

      const context = createSilentAudioContext();
      run.context = context;
      await context.audioWorklet.addModule(extensionUrl("pcm-capture-worklet.js"));
      if (run.closed || this.active !== run) {
        this.teardownAudio(run);
        return;
      }

      if (context.state === "suspended") {
        await context.resume();
      }
      if (run.closed || this.active !== run) {
        this.teardownAudio(run);
        return;
      }

      // Align the clock right as audio capture begins.
      run.startedAtMs = this.options.elapsedMs();
      this.worker.postMessage({
        type: "start",
        runId,
        language,
        starterLanguage: readTinyAsrStarterLanguage(),
        ...(this.options.modelBaseUrl ? { modelBaseUrl: this.options.modelBaseUrl } : {})
      });

      const stream = new MediaStream([track]);
      const source = context.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(context, WORKLET_PROCESSOR_NAME);
      const mutedGain = context.createGain();
      mutedGain.gain.value = 0;

      run.source = source;
      run.worklet = worklet;
      run.mutedGain = mutedGain;

      worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (run.closed || this.active !== run) return;
        const pcm = event.data;
        if (!(pcm instanceof Float32Array) || pcm.length === 0) return;
        this.worker.postMessage({ type: "audio", runId, pcm }, [pcm.buffer]);
      };

      source.connect(worklet);
      worklet.connect(mutedGain);
      mutedGain.connect(context.destination);
    } catch (error) {
      this.teardownAudio(run);
      if (this.active === run) {
        this.active = null;
        this.options.onState({
          transcript: "unavailable",
          message: error instanceof Error ? error.message : "Could not capture microphone audio for TinyASR."
        });
      }
    }
  }

  private teardownAudio(run: ActiveCapture): void {
    run.closed = true;
    if (run.worklet) {
      run.worklet.port.onmessage = null;
      run.worklet.disconnect();
      run.worklet = null;
    }
    run.source?.disconnect();
    run.source = null;
    run.mutedGain?.disconnect();
    run.mutedGain = null;
    if (run.context) {
      const ctx = run.context;
      run.context = null;
      void ctx.close().catch(() => undefined);
    }
  }

  private awaitFinalPass(run: ActiveCapture): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (this.finishing === run) this.finishing = null;
        this.worker.postMessage({ type: "cancel", runId: run.runId });
        resolve();
      }, FINISH_TIMEOUT_MS);

      run.finishResolve = () => {
        clearTimeout(timer);
        if (this.finishing === run) this.finishing = null;
        resolve();
      };

      this.worker.postMessage({ type: "finish", runId: run.runId });
    });
  }

  private handleWorkerMessage(message: WorkerIncoming): void {
    if (!message) return;
    if (message.type === "state") {
      if (this.active?.runId !== message.runId) return;
      if (message.status === "ready") {
        this.options.onState({ transcript: "on", message: null });
      } else if (message.status === "downloading") {
        this.options.onState({ transcript: "on", message: message.detail });
      } else {
        this.options.onState({
          transcript: "unavailable",
          message: message.detail ?? "TinyASR could not start."
        });
      }
      return;
    }

    if (message.type === "events") {
      const run = this.findRun(message.runId);
      if (!run) return;
      if (message.reset) {
        this.resetRunLines(run);
        this.applyEvents(run, message.detectedLang, message.events, "replace");
        return;
      }
      this.applyEvents(run, message.detectedLang, message.events, "append");
      return;
    }

    if (message.type === "finished") {
      const run = this.findRun(message.runId);
      if (!run) return;
      this.applyEvents(run, message.detectedLang, message.events, "append");
      if (this.lastInterim) {
        this.lastInterim = "";
        this.options.onHeard([], "");
      }
      run.finishResolve();
    }
  }

  private findRun(runId: number): ActiveCapture | null {
    if (this.active?.runId === runId) return this.active;
    if (this.finishing?.runId === runId) return this.finishing;
    return null;
  }

  private resetRunLines(run: ActiveCapture): void {
    this.allLines.splice(run.baseLineCount);
  }

  private applyEvents(
    run: ActiveCapture,
    detectedLang: string,
    events: readonly TinyAsrSessionEvent[],
    mode: "append" | "replace"
  ): void {
    if (detectedLang) {
      run.detectedLang = detectedLang;
      this.lastDetectedLang = detectedLang;
      this.usedLangs.add(detectedLang);
      saveTinyAsrLastDetectedLanguage(detectedLang);
    }

    let replaced = mode === "replace";
    const committedWords: TinyAsrWord[] = [];
    let interim = this.lastInterim;
    let interimUpdated = false;

    for (const ev of events) {
      if (ev.type === "commit") {
        committedWords.push(...ev.words);
        interim = "";
        interimUpdated = true;
      } else if (ev.type === "replace") {
        this.resetRunLines(run);
        committedWords.length = 0;
        committedWords.push(...ev.words);
        interim = "";
        interimUpdated = true;
        replaced = true;
      } else if (ev.type === "partial") {
        interim = joinTinyAsrWords([...ev.open, ...ev.tail]);
        interimUpdated = true;
      }
    }

    let addedLines: VoiceLine[] = [];
    if (committedWords.length > 0) {
      addedLines = tinyAsrWordsToVoiceLines({
        sessionId: this.options.sessionId,
        startOffsetMs: run.startedAtMs,
        words: committedWords,
        startIndex: this.allLines.length
      });
    }

    if (addedLines.length > 0) {
      // Ensure monotonic ordering relative to earlier runs before a pause or mute.
      const prevEnd = this.allLines.at(-1)?.endMs ?? 0;
      for (const line of addedLines) {
        const startMs = Math.max(line.startMs, prevEnd);
        const endMs = Math.max(startMs, line.endMs);
        this.allLines.push({ ...line, startMs, endMs });
      }
    }

    if (interimUpdated) this.lastInterim = interim;

    if (replaced && this.options.onReplace) {
      this.options.onReplace([...this.allLines], this.lastInterim);
      return;
    }
    if (addedLines.length > 0 || interimUpdated) {
      this.options.onHeard(addedLines, this.lastInterim);
    }
  }
}
