/// <reference lib="webworker" />

import { env, pipeline } from "@huggingface/transformers";

// Embedded on-device Whisper Small worker (`onnx-community/whisper-small`).
// Loaded lazily as its own worker bundle so the main viewer bundle stays untouched.

export const WHISPER_SMALL_MODEL_ID = "onnx-community/whisper-small";

type WorkerLanguage = "auto" | "en-vi" | "vi" | "en";

type TranscribeRequest = {
  type: "transcribe";
  requestId: number;
  pcm: Float32Array;
  language: WorkerLanguage;
};

type ProgressPayload = {
  type: "progress";
  requestId: number;
  stage: "downloading" | "loading" | "transcribing";
  percent: number | null;
  detail: string;
  device: "webgpu" | "wasm";
};

type ResultChunk = {
  text: string;
  timestamp: [number | null, number | null];
};

type ResultPayload = {
  type: "result";
  requestId: number;
  device: "webgpu" | "wasm";
  model: string;
  text: string;
  chunks: ResultChunk[];
};

type ErrorPayload = {
  type: "error";
  requestId: number;
  message: string;
};

type OutgoingMessage = ProgressPayload | ResultPayload | ErrorPayload;

type AsrPipeline = (
  audio: Float32Array,
  options: Record<string, unknown>
) => Promise<{
  text?: string;
  chunks?: Array<{ text?: string; timestamp?: [number | null, number | null] }>;
}>;

const scope = self as unknown as DedicatedWorkerGlobalScope;

const post = (message: OutgoingMessage): void => {
  scope.postMessage(message);
};

// Always fetch ONNX weights from Hugging Face Hub and cache them in browser Cache Storage.
env.allowLocalModels = false;
env.useBrowserCache = true;

let cachedPipeline: { device: "webgpu" | "wasm"; run: AsrPipeline } | null = null;
let loadingPromise: Promise<{ device: "webgpu" | "wasm"; run: AsrPipeline }> | null = null;

async function hasWebGpu(): Promise<boolean> {
  const nav = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } };
  if (!nav.gpu) return false;
  try {
    return (await nav.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

async function createPipelineFor(
  device: "webgpu" | "wasm",
  requestId: number
): Promise<{ device: "webgpu" | "wasm"; run: AsrPipeline }> {
  const fileProgress = new Map<string, { loaded: number; total: number }>();

  const progressCallback = (info: {
    status?: string;
    file?: string;
    loaded?: number;
    total?: number;
    progress?: number;
  }): void => {
    if (info.status === "progress" && info.file) {
      const loaded = typeof info.loaded === "number" ? info.loaded : 0;
      const total = typeof info.total === "number" ? info.total : 0;
      if (total > 0) fileProgress.set(info.file, { loaded, total });
      let sumLoaded = 0;
      let sumTotal = 0;
      for (const entry of fileProgress.values()) {
        sumLoaded += entry.loaded;
        sumTotal += entry.total;
      }
      const percent =
        sumTotal > 0
          ? Math.min(99, Math.round((sumLoaded / sumTotal) * 100))
          : typeof info.progress === "number"
            ? Math.min(99, Math.round(info.progress))
            : null;
      post({
        type: "progress",
        requestId,
        stage: "downloading",
        percent,
        detail: `Downloading Whisper Small (${device === "webgpu" ? "WebGPU" : "WASM"})…`,
        device
      });
      return;
    }
    if (info.status === "initiate" || info.status === "download") {
      post({
        type: "progress",
        requestId,
        stage: "downloading",
        percent: null,
        detail: `Preparing Whisper Small (${device === "webgpu" ? "WebGPU" : "WASM"})…`,
        device
      });
    } else if (info.status === "ready") {
      post({
        type: "progress",
        requestId,
        stage: "loading",
        percent: 100,
        detail: `Whisper Small ready (${device === "webgpu" ? "WebGPU" : "WASM"})`,
        device
      });
    }
  };

  // WebGPU uses fp16 encoder + q4 merged decoder for speed and modest VRAM; WASM uses q8 (~237 MB).
  const dtype =
    device === "webgpu"
      ? ({ encoder_model: "fp16", decoder_model_merged: "q4" } as const)
      : ("q8" as const);

  const run = (await (pipeline as unknown as (
    task: "automatic-speech-recognition",
    model: string,
    options: Record<string, unknown>
  ) => Promise<AsrPipeline>)("automatic-speech-recognition", WHISPER_SMALL_MODEL_ID, {
    device,
    dtype,
    progress_callback: progressCallback
  })) as AsrPipeline;

  return { device, run };
}

async function ensurePipeline(requestId: number): Promise<{ device: "webgpu" | "wasm"; run: AsrPipeline }> {
  if (cachedPipeline) return cachedPipeline;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const preferWebGpu = await hasWebGpu();
    if (preferWebGpu) {
      try {
        const built = await createPipelineFor("webgpu", requestId);
        cachedPipeline = built;
        return built;
      } catch {
        // Fall back cleanly to WASM CPU when WebGPU shader compilation or adapter init fails.
      }
    }
    const built = await createPipelineFor("wasm", requestId);
    cachedPipeline = built;
    return built;
  })();

  try {
    return await loadingPromise;
  } finally {
    loadingPromise = null;
  }
}

function whisperLanguageOption(language: WorkerLanguage): string | undefined {
  if (language === "vi") return "vietnamese";
  if (language === "en") return "english";
  // Leaving language unset lets Whisper auto-detect per 30s chunk for EN + VI speech.
  return undefined;
}

scope.addEventListener("message", (event: MessageEvent<TranscribeRequest>) => {
  const payload = event.data;
  if (!payload || payload.type !== "transcribe") return;

  void (async () => {
    try {
      const active = await ensurePipeline(payload.requestId);
      post({
        type: "progress",
        requestId: payload.requestId,
        stage: "transcribing",
        percent: null,
        detail: `Transcribing on this device (${active.device === "webgpu" ? "WebGPU" : "WASM"})…`,
        device: active.device
      });

      const language = whisperLanguageOption(payload.language);
      const output = await active.run(payload.pcm, {
        task: "transcribe",
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
        ...(language ? { language } : {})
      });

      const chunks: ResultChunk[] = (output.chunks ?? [])
        .filter((chunk) => typeof chunk.text === "string" && chunk.text.trim().length > 0)
        .map((chunk) => ({
          text: chunk.text?.trim() ?? "",
          timestamp: chunk.timestamp ?? [null, null]
        }));

      post({
        type: "result",
        requestId: payload.requestId,
        device: active.device,
        model: WHISPER_SMALL_MODEL_ID,
        text: (output.text ?? "").trim(),
        chunks
      });
    } catch (error) {
      post({
        type: "error",
        requestId: payload.requestId,
        message: error instanceof Error ? error.message : "On-device Whisper Small failed."
      });
    }
  })();
});
