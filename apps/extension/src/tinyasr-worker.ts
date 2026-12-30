/// <reference lib="webworker" />

import {
  fetchTinyAsrFile,
  requiredTinyAsrFilesForLanguage,
  resolveTinyAsrOption,
  TINYASR_DEFAULT_BEAM,
  TINYASR_HF_MODEL_BASE_URL,
  TINYASR_LID_FILE,
  TINYASR_SAMPLE_RATE,
  TINYASR_VAD_FILE,
  TinyAsrWasmEngine,
  type TinyAsrLiveHandle,
  type TinyAsrSessionEvent
} from "@jittle-lamp/shared";

// Embedded TinyASR live streaming + second-pass worker for the Chrome extension.
// Runs in both `offscreen.html` (recording) and `voice-setup.html` (setup & live test).

type IncomingMessage =
  | { type: "download"; requestId: number; language: string; modelBaseUrl?: string }
  | { type: "start"; runId: number; language: string; modelBaseUrl?: string }
  | { type: "audio"; runId: number; pcm: Float32Array }
  | { type: "finish"; runId: number }
  | { type: "cancel"; runId: number };

type OutgoingMessage =
  | { type: "download-progress"; requestId: number; percent: number | null; detail: string }
  | { type: "downloaded"; requestId: number }
  | { type: "download-error"; requestId: number; message: string }
  | { type: "state"; runId: number; status: "downloading" | "ready" | "error"; detail: string | null }
  | { type: "events"; runId: number; reset: boolean; detectedLang: string; events: TinyAsrSessionEvent[] }
  | { type: "finished"; runId: number; detectedLang: string; events: TinyAsrSessionEvent[] };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: OutgoingMessage): void => {
  scope.postMessage(message);
};

// Bilingual EN + VI live language detection checkpoints (seconds of audible speech -> min probability).
const BILINGUAL_LID_CHECKPOINTS: ReadonlyArray<readonly [number, number]> = [
  [1.5, 0.85],
  [3.5, 0.78]
];
const MAX_BUFFERED_BILINGUAL_SAMPLES = 6 * TINYASR_SAMPLE_RATE;

type ActiveRun = {
  runId: number;
  language: string;
  modelBaseUrl: string;
  bilingual: boolean;
  activeLang: string;
  activeFile: string;
  session: TinyAsrLiveHandle | null;
  ready: boolean;
  cancelled: boolean;
  pendingAudio: Float32Array[];
  /** Buffered audio kept briefly for bilingual EN/VI auto-switch replay. */
  bilingualBuffer: Float32Array[];
  bilingualSamples: number;
  lidStep: number;
  lidDone: boolean;
};

let engine: TinyAsrWasmEngine | null = null;
let vadBytes: Uint8Array | null = null;
let bootPromise: Promise<TinyAsrWasmEngine> | null = null;
let activeRun: ActiveRun | null = null;

async function ensureEngine(modelBaseUrl: string): Promise<TinyAsrWasmEngine> {
  if (engine && vadBytes) return engine;
  if (bootPromise) return bootPromise;

  bootPromise = (async () => {
    const wasmUrl = new URL("./tinyasr-relaxed.wasm", self.location.href);
    const [wasmResponse, fetchedVad] = await Promise.all([
      fetch(wasmUrl),
      fetchTinyAsrFile(TINYASR_VAD_FILE, { baseUrl: modelBaseUrl })
    ]);
    if (!wasmResponse.ok) {
      throw new Error(`Could not load TinyASR runtime (HTTP ${wasmResponse.status}).`);
    }
    vadBytes = fetchedVad;
    engine = TinyAsrWasmEngine.create(await wasmResponse.arrayBuffer());
    return engine;
  })();

  try {
    return await bootPromise;
  } finally {
    bootPromise = null;
  }
}

async function ensureModelLoaded(
  activeEngine: TinyAsrWasmEngine,
  fileName: string,
  modelBaseUrl: string,
  onProgress?: (loaded: number, total: number | null) => void
): Promise<void> {
  if (activeEngine.hasModel(fileName)) return;
  if (!vadBytes) throw new Error("Silero VAD weights are not loaded.");
  const bytes = await fetchTinyAsrFile(fileName, {
    baseUrl: modelBaseUrl,
    ...(onProgress ? { onProgress } : {})
  });
  activeEngine.loadModel(fileName, bytes, vadBytes);
}

async function ensureLidLoaded(
  activeEngine: TinyAsrWasmEngine,
  modelBaseUrl: string,
  onProgress?: (loaded: number, total: number | null) => void
): Promise<void> {
  if (activeEngine.hasLid()) return;
  if (!vadBytes) throw new Error("Silero VAD weights are not loaded.");
  const bytes = await fetchTinyAsrFile(TINYASR_LID_FILE, {
    baseUrl: modelBaseUrl,
    ...(onProgress ? { onProgress } : {})
  });
  activeEngine.loadLid(bytes, vadBytes);
}

function dropActiveRun(): void {
  if (!activeRun) return;
  activeRun.cancelled = true;
  activeRun.session?.free();
  activeRun.session = null;
  activeRun = null;
}

async function handleDownload(message: Extract<IncomingMessage, { type: "download" }>): Promise<void> {
  try {
    const modelBaseUrl = message.modelBaseUrl ?? TINYASR_HF_MODEL_BASE_URL;
    const files = requiredTinyAsrFilesForLanguage(message.language);
    if (files.length === 0) {
      post({ type: "downloaded", requestId: message.requestId });
      return;
    }

    const totalFiles = files.length;
    for (let index = 0; index < totalFiles; index += 1) {
      const file = files[index]!;
      await fetchTinyAsrFile(file, {
        baseUrl: modelBaseUrl,
        onProgress: (loaded, total) => {
          let fileFraction = 0;
          if (total && total > 0) {
            fileFraction = Math.min(1, loaded / total);
          }
          const overall = Math.min(99, Math.round(((index + fileFraction) / totalFiles) * 100));
          post({
            type: "download-progress",
            requestId: message.requestId,
            percent: overall,
            detail: `Downloading speech model (${index + 1}/${totalFiles})…`
          });
        }
      });
    }

    post({ type: "download-progress", requestId: message.requestId, percent: 100, detail: "Model ready." });
    post({ type: "downloaded", requestId: message.requestId });
  } catch (error) {
    post({
      type: "download-error",
      requestId: message.requestId,
      message: error instanceof Error ? error.message : "Could not download the speech model."
    });
  }
}

async function handleStart(message: Extract<IncomingMessage, { type: "start" }>): Promise<void> {
  dropActiveRun();

  const option = resolveTinyAsrOption(message.language);
  if (!option) {
    post({
      type: "state",
      runId: message.runId,
      status: "error",
      detail: "This language is not available in TinyASR."
    });
    return;
  }

  const bilingual = option.tinyasrLang === "auto-en-vi";
  const initialLang = bilingual ? "vi" : option.tinyasrLang;
  const run: ActiveRun = {
    runId: message.runId,
    language: message.language,
    modelBaseUrl: message.modelBaseUrl ?? TINYASR_HF_MODEL_BASE_URL,
    bilingual,
    activeLang: initialLang,
    activeFile: option.modelFile,
    session: null,
    ready: false,
    cancelled: false,
    pendingAudio: [],
    bilingualBuffer: [],
    bilingualSamples: 0,
    lidStep: 0,
    lidDone: !bilingual
  };
  activeRun = run;

  try {
    post({
      type: "state",
      runId: run.runId,
      status: "downloading",
      detail: `Loading TinyASR (${option.name})…`
    });
    const activeEngine = await ensureEngine(run.modelBaseUrl);
    if (run.cancelled) return;

    await ensureModelLoaded(activeEngine, run.activeFile, run.modelBaseUrl, (loaded, total) => {
      if (run.cancelled) return;
      let pct = "";
      if (total && total > 0) {
        pct = ` (${Math.min(99, Math.round((loaded / total) * 100))}%)`;
      }
      post({
        type: "state",
        runId: run.runId,
        status: "downloading",
        detail: `Downloading TinyASR model${pct}…`
      });
    });
    if (run.cancelled) return;

    if (bilingual) {
      await ensureLidLoaded(activeEngine, run.modelBaseUrl);
      if (run.cancelled) return;
      if (option.secondaryModelFile) {
        await ensureModelLoaded(activeEngine, option.secondaryModelFile, run.modelBaseUrl);
        if (run.cancelled) return;
      }
    }

    run.session = activeEngine.startSession({
      fileKey: run.activeFile,
      lang: run.activeLang,
      beam: TINYASR_DEFAULT_BEAM
    });
    run.ready = true;
    post({ type: "state", runId: run.runId, status: "ready", detail: null });

    // Replay any microphone chunks that arrived while the model initialized.
    const backlog = run.pendingAudio.splice(0, run.pendingAudio.length);
    for (const chunk of backlog) {
      if (run.cancelled) return;
      processAudioChunk(run, chunk);
    }
  } catch (error) {
    if (run.cancelled) return;
    post({
      type: "state",
      runId: run.runId,
      status: "error",
      detail: error instanceof Error ? error.message : "TinyASR could not start."
    });
  }
}

function maybeSwitchBilingualLanguage(run: ActiveRun): void {
  if (run.lidDone || !engine || !engine.hasLid()) return;
  const checkpoint = BILINGUAL_LID_CHECKPOINTS[run.lidStep];
  if (!checkpoint) {
    run.lidDone = true;
    run.bilingualBuffer = [];
    return;
  }
  const [minSec, minProb] = checkpoint;
  if (run.bilingualSamples < minSec * TINYASR_SAMPLE_RATE) return;

  run.lidStep += 1;
  const combined = new Float32Array(run.bilingualSamples);
  let offset = 0;
  for (const piece of run.bilingualBuffer) {
    combined.set(piece, offset);
    offset += piece.length;
  }

  const detected = engine.detectLanguage(combined, "vi,en");
  if (!detected || detected.probability < minProb) {
    if (run.lidStep >= BILINGUAL_LID_CHECKPOINTS.length) {
      run.lidDone = true;
      run.bilingualBuffer = [];
    }
    return;
  }

  run.lidDone = true;
  if (detected.lang === run.activeLang) {
    run.bilingualBuffer = [];
    return;
  }

  const targetOption = resolveTinyAsrOption(detected.lang);
  if (!targetOption || !engine.hasModel(targetOption.modelFile)) {
    run.bilingualBuffer = [];
    return;
  }

  // Switch live session to the detected language and replay buffered audio so zero words are lost.
  run.session?.free();
  run.activeLang = targetOption.tinyasrLang;
  run.activeFile = targetOption.modelFile;
  run.session = engine.startSession({
    fileKey: run.activeFile,
    lang: run.activeLang,
    beam: TINYASR_DEFAULT_BEAM
  });

  const replayEvents: TinyAsrSessionEvent[] = [];
  for (const piece of run.bilingualBuffer) {
    replayEvents.push(...run.session.push(piece));
  }
  run.bilingualBuffer = [];
  post({
    type: "events",
    runId: run.runId,
    reset: true,
    detectedLang: run.activeLang,
    events: replayEvents
  });
}

function processAudioChunk(run: ActiveRun, pcm: Float32Array): void {
  if (run.cancelled) return;
  if (!run.ready || !run.session) {
    // Cap backlog at ~30s while downloading so memory stays bounded.
    if (run.pendingAudio.length < 750) {
      run.pendingAudio.push(pcm);
    }
    return;
  }

  if (!run.lidDone && run.bilingualSamples < MAX_BUFFERED_BILINGUAL_SAMPLES) {
    run.bilingualBuffer.push(pcm.slice());
    run.bilingualSamples += pcm.length;
  }

  const events = run.session.push(pcm);
  if (events.length > 0) {
    post({
      type: "events",
      runId: run.runId,
      reset: false,
      detectedLang: run.activeLang,
      events
    });
  }

  if (!run.lidDone) {
    maybeSwitchBilingualLanguage(run);
  }
}

function handleFinish(runId: number): void {
  const run = activeRun;
  if (!run || run.runId !== runId) {
    post({ type: "finished", runId, detectedLang: "", events: [] });
    return;
  }
  activeRun = null;
  run.cancelled = true;
  const events = run.session ? run.session.finish() : [];
  run.session?.free();
  run.session = null;
  post({ type: "finished", runId, detectedLang: run.activeLang, events });
}

scope.addEventListener("message", (event: MessageEvent<IncomingMessage>) => {
  const message = event.data;
  if (!message) return;
  switch (message.type) {
    case "download":
      void handleDownload(message);
      return;
    case "start":
      void handleStart(message);
      return;
    case "audio":
      if (activeRun && activeRun.runId === message.runId) {
        processAudioChunk(activeRun, message.pcm);
      }
      return;
    case "finish":
      handleFinish(message.runId);
      return;
    case "cancel":
      if (activeRun && activeRun.runId === message.runId) {
        dropActiveRun();
      }
      return;
  }
});
