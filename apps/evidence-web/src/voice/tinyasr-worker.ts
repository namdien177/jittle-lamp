/// <reference lib="webworker" />

import {
  allTinyAsrAutoCandidates,
  canUseWasmRelaxedSimd,
  fetchTinyAsrFile,
  resolveTinyAsrOption,
  splitPcmIntoSpeechSegments,
  TINYASR_DEFAULT_BEAM,
  TINYASR_HF_MODEL_BASE_URL,
  TINYASR_LID_FILE,
  TINYASR_SAMPLE_RATE,
  TINYASR_VAD_FILE,
  tinyAsrBcp47ForLang,
  tinyAsrModelIdForLang,
  TinyAsrWasmEngine,
  type TinyAsrContextBias,
  type TinyAsrWord,
  type VoiceTranscriptionLanguageMode
} from "@jittle-lamp/shared";

// Embedded on-device TinyASR Web Worker (Apache 2.0, ~861 KB WASM + ~35 MB INT4 models).
// Loaded lazily as `/tinyasr-worker.js` so the main viewer bundle stays fast.

type TranscribeRequest = {
  type: "transcribe";
  requestId: number;
  pcm: Float32Array;
  language: VoiceTranscriptionLanguageMode;
  context?: TinyAsrContextBias | null;
  modelBaseUrl?: string;
};

type ProgressPayload = {
  type: "progress";
  requestId: number;
  stage: "downloading" | "detecting" | "loading" | "transcribing";
  percent: number | null;
  detail: string;
  runtime: "wasm-relaxed" | "wasm";
};

type ResultPayload = {
  type: "result";
  requestId: number;
  runtime: "wasm-relaxed" | "wasm";
  model: string;
  language: string;
  words: TinyAsrWord[];
};

type ErrorPayload = {
  type: "error";
  requestId: number;
  message: string;
};

type OutgoingMessage = ProgressPayload | ResultPayload | ErrorPayload;

const scope = self as unknown as DedicatedWorkerGlobalScope;

const post = (message: OutgoingMessage): void => {
  scope.postMessage(message);
};

let engine: TinyAsrWasmEngine | null = null;
let engineRuntime: "wasm-relaxed" | "wasm" = "wasm";
let vadBytes: Uint8Array | null = null;
let initPromise: Promise<TinyAsrWasmEngine> | null = null;

async function loadWasmBytes(): Promise<{ bytes: ArrayBuffer; runtime: "wasm-relaxed" | "wasm" }> {
  if (canUseWasmRelaxedSimd()) {
    try {
      const relaxed = await fetch(new URL("/tinyasr-relaxed.wasm", self.location.origin));
      if (relaxed.ok) {
        const bytes = await relaxed.arrayBuffer();
        if (WebAssembly.validate(bytes)) {
          return { bytes, runtime: "wasm-relaxed" };
        }
      }
    } catch {
      // Fall back to baseline SIMD128 build.
    }
  }
  const plain = await fetch(new URL("/tinyasr.wasm", self.location.origin));
  if (!plain.ok) {
    throw new Error(`Could not load TinyASR WebAssembly runtime (HTTP ${plain.status}).`);
  }
  return { bytes: await plain.arrayBuffer(), runtime: "wasm" };
}

async function ensureEngine(requestId: number, modelBaseUrl: string): Promise<TinyAsrWasmEngine> {
  if (engine && vadBytes) return engine;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    post({
      type: "progress",
      requestId,
      stage: "loading",
      percent: null,
      detail: "Loading TinyASR WebAssembly runtime…",
      runtime: engineRuntime
    });
    const [{ bytes: wasmBytes, runtime }, fetchedVad] = await Promise.all([
      loadWasmBytes(),
      fetchTinyAsrFile(TINYASR_VAD_FILE, { baseUrl: modelBaseUrl })
    ]);
    engineRuntime = runtime;
    vadBytes = fetchedVad;
    engine = TinyAsrWasmEngine.create(wasmBytes);
    return engine;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

async function ensureLid(
  activeEngine: TinyAsrWasmEngine,
  requestId: number,
  modelBaseUrl: string
): Promise<void> {
  if (activeEngine.hasLid()) return;
  if (!vadBytes) throw new Error("Silero VAD weights are not loaded.");
  post({
    type: "progress",
    requestId,
    stage: "downloading",
    percent: null,
    detail: "Loading TinyASR language detector (~4 MB)…",
    runtime: engineRuntime
  });
  const lidBytes = await fetchTinyAsrFile(TINYASR_LID_FILE, {
    baseUrl: modelBaseUrl,
    onProgress: (loaded, total) => {
      const percent = total ? Math.min(99, Math.round((loaded / total) * 100)) : null;
      post({
        type: "progress",
        requestId,
        stage: "downloading",
        percent,
        detail: "Downloading language detector…",
        runtime: engineRuntime
      });
    }
  });
  activeEngine.loadLid(lidBytes, vadBytes);
}

async function ensureLanguagePack(
  activeEngine: TinyAsrWasmEngine,
  fileName: string,
  label: string,
  requestId: number,
  modelBaseUrl: string
): Promise<void> {
  if (activeEngine.hasModel(fileName)) return;
  if (!vadBytes) throw new Error("Silero VAD weights are not loaded.");

  const modelBytes = await fetchTinyAsrFile(fileName, {
    baseUrl: modelBaseUrl,
    onProgress: (loaded, total) => {
      const percent = total ? Math.min(99, Math.round((loaded / total) * 100)) : null;
      post({
        type: "progress",
        requestId,
        stage: "downloading",
        percent,
        detail: `Downloading TinyASR ${label} model…`,
        runtime: engineRuntime
      });
    }
  });

  post({
    type: "progress",
    requestId,
    stage: "loading",
    percent: null,
    detail: `Initializing TinyASR ${label} model…`,
    runtime: engineRuntime
  });
  activeEngine.loadModel(fileName, modelBytes, vadBytes);
}

async function runSingleLanguage(input: {
  activeEngine: TinyAsrWasmEngine;
  requestId: number;
  pcm: Float32Array;
  langCode: string;
  context: TinyAsrContextBias | null;
  modelBaseUrl: string;
}): Promise<{ words: TinyAsrWord[]; model: string; language: string }> {
  const option = resolveTinyAsrOption(input.langCode) ?? resolveTinyAsrOption("en-US")!;
  await ensureLanguagePack(
    input.activeEngine,
    option.modelFile,
    option.name,
    input.requestId,
    input.modelBaseUrl
  );

  post({
    type: "progress",
    requestId: input.requestId,
    stage: "transcribing",
    percent: 0,
    detail: `Transcribing (${option.name})…`,
    runtime: engineRuntime
  });

  const words = input.activeEngine.transcribeFile({
    fileKey: option.modelFile,
    lang: option.tinyasrLang,
    pcm: input.pcm,
    beam: TINYASR_DEFAULT_BEAM,
    context: input.context,
    onProgress: (fraction) => {
      post({
        type: "progress",
        requestId: input.requestId,
        stage: "transcribing",
        percent: Math.min(99, Math.round(fraction * 100)),
        detail: `Transcribing (${option.name})…`,
        runtime: engineRuntime
      });
    }
  });

  return {
    words,
    model: tinyAsrModelIdForLang(option.tinyasrLang),
    language: option.bcp47
  };
}

/**
 * Bilingual English + Vietnamese mode: splits audio at natural silences, runs `tinylid`
 * per speech segment, routes pure-English utterances to `en-ru-uk.tzf` and Vietnamese /
 * Viet-lish utterances to `vi.tzf` (which natively handles inline English code-switching),
 * and downloads only the pack(s) actually spoken in the recording.
 */
async function runBilingualEnVi(input: {
  activeEngine: TinyAsrWasmEngine;
  requestId: number;
  pcm: Float32Array;
  context: TinyAsrContextBias | null;
  modelBaseUrl: string;
}): Promise<{ words: TinyAsrWord[]; model: string; language: string }> {
  await ensureLid(input.activeEngine, input.requestId, input.modelBaseUrl);

  post({
    type: "progress",
    requestId: input.requestId,
    stage: "detecting",
    percent: null,
    detail: "Detecting English & Vietnamese speech segments…",
    runtime: engineRuntime
  });

  const segments = splitPcmIntoSpeechSegments(input.pcm);
  const routed = segments.map((segment) => {
    const slice = input.pcm.subarray(segment.startSample, segment.endSample);
    const detected = input.activeEngine.detectLanguage(slice, "vi,en");
    // Require clear English confidence before switching off `vi.tzf`, since `vi.tzf`
    // natively supports Vietnamese + inline English words while `en-ru-uk.tzf` cannot write Vietnamese.
    let lang: "en" | "vi" = "vi";
    if (detected?.lang === "en" && detected.probability >= 0.72) {
      lang = "en";
    }
    return { segment, lang };
  });

  // Merge adjacent segments that share the same detected language to keep full context across pauses.
  const grouped: Array<{ startSample: number; endSample: number; lang: "en" | "vi" }> = [];
  for (const item of routed) {
    const prev = grouped.at(-1);
    if (prev && prev.lang === item.lang) {
      prev.endSample = item.segment.endSample;
      continue;
    }
    grouped.push({
      startSample: item.segment.startSample,
      endSample: item.segment.endSample,
      lang: item.lang
    });
  }

  const usedLangs = new Set(grouped.map((entry) => entry.lang));
  const viOption = resolveTinyAsrOption("vi-VN")!;
  const enOption = resolveTinyAsrOption("en-US")!;

  if (usedLangs.has("vi")) {
    await ensureLanguagePack(
      input.activeEngine,
      viOption.modelFile,
      viOption.name,
      input.requestId,
      input.modelBaseUrl
    );
  }
  if (usedLangs.has("en")) {
    await ensureLanguagePack(
      input.activeEngine,
      enOption.modelFile,
      enOption.name,
      input.requestId,
      input.modelBaseUrl
    );
  }

  const totalSamples = grouped.reduce((sum, item) => sum + (item.endSample - item.startSample), 0);
  let completedSamples = 0;
  const allWords: TinyAsrWord[] = [];

  for (const group of grouped) {
    const slice = input.pcm.subarray(group.startSample, group.endSample);
    const offsetSec = group.startSample / TINYASR_SAMPLE_RATE;
    const option = group.lang === "en" ? enOption : viOption;

    const words = input.activeEngine.transcribeFile({
      fileKey: option.modelFile,
      lang: option.tinyasrLang,
      pcm: slice,
      beam: TINYASR_DEFAULT_BEAM,
      context: input.context,
      onProgress: (fraction) => {
        const covered = completedSamples + slice.length * fraction;
        let percent = 0;
        if (totalSamples > 0) {
          percent = Math.min(99, Math.round((covered / totalSamples) * 100));
        }
        post({
          type: "progress",
          requestId: input.requestId,
          stage: "transcribing",
          percent,
          detail: `Transcribing (${option.name})…`,
          runtime: engineRuntime
        });
      }
    });

    for (const word of words) {
      allWords.push({
        ...word,
        start: word.start + offsetSec,
        end: word.end + offsetSec
      });
    }
    completedSamples += slice.length;
  }

  return {
    words: allWords,
    model: resolveBilingualModel(usedLangs),
    language: resolveBilingualLanguage(usedLangs)
  };
}

function resolveBilingualModel(usedLangs: ReadonlySet<"en" | "vi">): string {
  if (usedLangs.size > 1) return "tinyasr/en-vi";
  if (usedLangs.has("en")) return "tinyasr/en";
  return "tinyasr/vi";
}

function resolveBilingualLanguage(usedLangs: ReadonlySet<"en" | "vi">): string {
  if (usedLangs.size > 1) return "mul";
  if (usedLangs.has("en")) return "en-US";
  return "vi-VN";
}

scope.addEventListener("message", (event: MessageEvent<TranscribeRequest>) => {
  const payload = event.data;
  if (!payload || payload.type !== "transcribe") return;

  void (async () => {
    try {
      const modelBaseUrl = payload.modelBaseUrl ?? TINYASR_HF_MODEL_BASE_URL;
      const activeEngine = await ensureEngine(payload.requestId, modelBaseUrl);
      const context = payload.context ?? null;

      let result: { words: TinyAsrWord[]; model: string; language: string };
      if (payload.language === "en-vi") {
        result = await runBilingualEnVi({
          activeEngine,
          requestId: payload.requestId,
          pcm: payload.pcm,
          context,
          modelBaseUrl
        });
      } else if (payload.language === "auto") {
        await ensureLid(activeEngine, payload.requestId, modelBaseUrl);
        post({
          type: "progress",
          requestId: payload.requestId,
          stage: "detecting",
          percent: null,
          detail: "Detecting spoken language…",
          runtime: engineRuntime
        });
        const probe = payload.pcm.subarray(0, Math.min(payload.pcm.length, 30 * TINYASR_SAMPLE_RATE));
        const detected = activeEngine.detectLanguage(probe, allTinyAsrAutoCandidates());
        const picked = detected && detected.probability >= 0.35 ? detected.lang : "en";
        result = await runSingleLanguage({
          activeEngine,
          requestId: payload.requestId,
          pcm: payload.pcm,
          langCode: picked,
          context,
          modelBaseUrl
        });
      } else {
        result = await runSingleLanguage({
          activeEngine,
          requestId: payload.requestId,
          pcm: payload.pcm,
          langCode: payload.language,
          context,
          modelBaseUrl
        });
      }

      post({
        type: "result",
        requestId: payload.requestId,
        runtime: engineRuntime,
        model: result.model,
        language: tinyAsrBcp47ForLang(result.language),
        words: result.words
      });
    } catch (error) {
      post({
        type: "error",
        requestId: payload.requestId,
        message: error instanceof Error ? error.message : "On-device TinyASR transcription failed."
      });
    }
  })();
});
