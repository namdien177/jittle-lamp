import {
  TINYASR_SAMPLE_RATE,
  tinyAsrWordsToVoiceLines,
  type ArchiveVoice,
  type TinyAsrContextBias,
  type TinyAsrWord,
  type VoiceLine,
  type VoiceTranscriptionLanguageMode
} from "@jittle-lamp/shared";

export type LocalTinyAsrProgress = {
  stage: "decoding" | "downloading" | "detecting" | "loading" | "transcribing";
  percent: number | null;
  detail: string;
  runtime: "wasm-relaxed" | "wasm" | null;
};

export type LocalTinyAsrResult = {
  runtime: "wasm-relaxed" | "wasm";
  model: string;
  lines: VoiceLine[];
  language: string;
};

type WorkerIncoming =
  | {
      type: "progress";
      requestId: number;
      stage: "downloading" | "detecting" | "loading" | "transcribing";
      percent: number | null;
      detail: string;
      runtime: "wasm-relaxed" | "wasm";
    }
  | {
      type: "result";
      requestId: number;
      runtime: "wasm-relaxed" | "wasm";
      model: string;
      language: string;
      words: TinyAsrWord[];
    }
  | {
      type: "error";
      requestId: number;
      message: string;
    };

/** Decodes a browser-recorded voice blob (e.g. Opus WebM) into 16 kHz mono Float32 PCM for TinyASR. */
export async function decodeVoiceTo16kMonoPcm(voiceBytes: Uint8Array): Promise<Float32Array> {
  const AudioCtx =
    globalThis.AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("This browser does not support Web Audio decoding.");
  }
  const context = new AudioCtx();
  try {
    const bufferCopy = voiceBytes.slice().buffer;
    const decoded = await context.decodeAudioData(bufferCopy);
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * TINYASR_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, targetFrames, TINYASR_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    // Copy so the Float32Array owns its ArrayBuffer for zero-copy Worker transfer.
    return new Float32Array(rendered.getChannelData(0));
  } finally {
    await context.close().catch(() => undefined);
  }
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

function getTinyAsrWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL("/tinyasr-worker.js", window.location.origin), {
      type: "module"
    });
  }
  return sharedWorker;
}

export function resetTinyAsrWorker(): void {
  sharedWorker?.terminate();
  sharedWorker = null;
}

export async function transcribeVoiceWithTinyAsr(input: {
  voiceBytes: Uint8Array;
  sessionId: string;
  voice: ArchiveVoice;
  languageMode: VoiceTranscriptionLanguageMode;
  context?: TinyAsrContextBias | null;
  modelBaseUrl?: string;
  signal?: AbortSignal;
  onProgress?: (progress: LocalTinyAsrProgress) => void;
}): Promise<LocalTinyAsrResult> {
  if (input.signal?.aborted) {
    throw new DOMException("Transcription cancelled.", "AbortError");
  }

  input.onProgress?.({
    stage: "decoding",
    percent: null,
    detail: "Decoding voice audio…",
    runtime: null
  });
  const pcm = await decodeVoiceTo16kMonoPcm(input.voiceBytes);
  if (input.signal?.aborted) {
    throw new DOMException("Transcription cancelled.", "AbortError");
  }

  const worker = getTinyAsrWorker();
  const requestId = nextRequestId;
  nextRequestId += 1;

  return new Promise<LocalTinyAsrResult>((resolve, reject) => {
    const cleanup = (): void => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      input.signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = (): void => {
      cleanup();
      resetTinyAsrWorker();
      reject(new DOMException("Transcription cancelled.", "AbortError"));
    };

    const onError = (event: ErrorEvent): void => {
      cleanup();
      resetTinyAsrWorker();
      reject(new Error(event.message || "TinyASR worker crashed."));
    };

    const onMessage = (event: MessageEvent<WorkerIncoming>): void => {
      const message = event.data;
      if (!message || message.requestId !== requestId) return;
      if (message.type === "progress") {
        input.onProgress?.({
          stage: message.stage,
          percent: message.percent,
          detail: message.detail,
          runtime: message.runtime
        });
        return;
      }
      if (message.type === "error") {
        cleanup();
        reject(new Error(message.message));
        return;
      }
      cleanup();
      const lines = tinyAsrWordsToVoiceLines({
        sessionId: input.sessionId,
        startOffsetMs: input.voice.startOffsetMs,
        words: message.words,
        baseVoice: input.voice
      });
      resolve({
        runtime: message.runtime,
        model: message.model,
        lines,
        language: message.language
      });
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const configuredBaseUrl =
      input.modelBaseUrl ??
      (globalThis as { __JITTLE_LAMP_TINYASR_MODEL_BASE__?: string }).__JITTLE_LAMP_TINYASR_MODEL_BASE__;

    worker.postMessage(
      {
        type: "transcribe",
        requestId,
        pcm,
        language: input.languageMode,
        context: input.context ?? null,
        ...(configuredBaseUrl ? { modelBaseUrl: configuredBaseUrl } : {})
      },
      [pcm.buffer]
    );
  });
}
