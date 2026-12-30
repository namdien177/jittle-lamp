import {
  generateArchiveEntryId,
  maskVoice,
  splitPhraseIntoLines,
  type ArchiveVoice,
  type VoiceLine,
  type VoiceTranscriptionLanguageMode
} from "@jittle-lamp/shared";

export const WHISPER_SMALL_MODEL_ID = "onnx-community/whisper-small";
const WHISPER_SAMPLE_RATE = 16_000;
const MAX_LINE_LENGTH = 500;
const MAX_LINES = 5_000;

export type LocalWhisperProgress = {
  stage: "decoding" | "downloading" | "loading" | "transcribing";
  percent: number | null;
  detail: string;
  device: "webgpu" | "wasm" | null;
};

export type LocalWhisperChunk = {
  text: string;
  timestamp: [number | null, number | null];
};

export type LocalWhisperResult = {
  device: "webgpu" | "wasm";
  model: string;
  lines: VoiceLine[];
  language: string | null;
};

type WorkerIncoming =
  | {
      type: "progress";
      requestId: number;
      stage: "downloading" | "loading" | "transcribing";
      percent: number | null;
      detail: string;
      device: "webgpu" | "wasm";
    }
  | {
      type: "result";
      requestId: number;
      device: "webgpu" | "wasm";
      model: string;
      text: string;
      chunks: LocalWhisperChunk[];
    }
  | {
      type: "error";
      requestId: number;
      message: string;
    };

/** Converts Whisper timestamp chunks into archive VoiceLines on the video clock, masked for secrets. */
export function whisperChunksToVoiceLines(input: {
  sessionId: string;
  startOffsetMs: number;
  durationMs: number;
  chunks: readonly LocalWhisperChunk[];
  text: string;
  baseVoice?: ArchiveVoice;
}): VoiceLine[] {
  const phrases: Array<{ text: string; startMs: number; endMs: number }> = [];
  const safeDuration = Math.max(1_000, Math.round(input.durationMs));

  for (let index = 0; index < input.chunks.length; index += 1) {
    const chunk = input.chunks[index];
    if (!chunk) continue;
    const text = chunk.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const [rawStart, rawEnd] = chunk.timestamp;
    const prevEndMs = phrases.at(-1)?.endMs ?? input.startOffsetMs;
    const startMs =
      typeof rawStart === "number" && Number.isFinite(rawStart)
        ? Math.max(input.startOffsetMs, Math.round(input.startOffsetMs + rawStart * 1_000))
        : prevEndMs;
    const nextStart = input.chunks[index + 1]?.timestamp[0];
    const fallbackEndMs =
      typeof nextStart === "number" && Number.isFinite(nextStart)
        ? Math.round(input.startOffsetMs + nextStart * 1_000)
        : input.startOffsetMs + safeDuration;
    const endMs =
      typeof rawEnd === "number" && Number.isFinite(rawEnd)
        ? Math.max(startMs, Math.round(input.startOffsetMs + rawEnd * 1_000))
        : Math.max(startMs, fallbackEndMs);
    phrases.push({ text, startMs, endMs });
  }

  if (phrases.length === 0 && input.text.trim()) {
    phrases.push({
      text: input.text.trim(),
      startMs: input.startOffsetMs,
      endMs: input.startOffsetMs + safeDuration
    });
  }

  const lines: VoiceLine[] = [];
  for (const phrase of phrases) {
    const previousEnd = lines.at(-1)?.endMs ?? 0;
    const startMs = Math.max(0, phrase.startMs, previousEnd);
    const endMs = Math.max(startMs, phrase.endMs);
    for (const split of splitPhraseIntoLines({ text: phrase.text, startMs, endMs })) {
      lines.push({
        id: generateArchiveEntryId(input.sessionId, "voice", lines.length),
        startMs: split.startMs,
        endMs: split.endMs,
        text: split.text.slice(0, MAX_LINE_LENGTH)
      });
      if (lines.length >= MAX_LINES) break;
    }
    if (lines.length >= MAX_LINES) break;
  }

  const draftVoice: ArchiveVoice = input.baseVoice
    ? { ...input.baseVoice, lines }
    : {
        mimeType: "audio/webm",
        startOffsetMs: input.startOffsetMs,
        durationMs: safeDuration,
        language: null,
        levels: [],
        lines
      };
  return maskVoice(draftVoice).lines;
}

/** Decodes a browser-recorded voice blob (e.g. Opus WebM) into 16 kHz mono Float32 PCM for Whisper. */
export async function decodeVoiceTo16kMonoPcm(voiceBytes: Uint8Array): Promise<Float32Array> {
  const AudioCtx = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("This browser does not support Web Audio decoding.");
  }
  const context = new AudioCtx();
  try {
    const bufferCopy = voiceBytes.slice().buffer;
    const decoded = await context.decodeAudioData(bufferCopy);
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * WHISPER_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, targetFrames, WHISPER_SAMPLE_RATE);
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

function getWhisperWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL("/whisper-worker.js", window.location.origin), {
      type: "module"
    });
  }
  return sharedWorker;
}

export function resetWhisperWorker(): void {
  sharedWorker?.terminate();
  sharedWorker = null;
}

export async function transcribeVoiceInBrowser(input: {
  voiceBytes: Uint8Array;
  sessionId: string;
  voice: ArchiveVoice;
  languageMode: VoiceTranscriptionLanguageMode;
  signal?: AbortSignal;
  onProgress?: (progress: LocalWhisperProgress) => void;
}): Promise<LocalWhisperResult> {
  if (input.signal?.aborted) {
    throw new DOMException("Transcription cancelled.", "AbortError");
  }

  input.onProgress?.({
    stage: "decoding",
    percent: null,
    detail: "Decoding voice audio…",
    device: null
  });
  const pcm = await decodeVoiceTo16kMonoPcm(input.voiceBytes);
  if (input.signal?.aborted) {
    throw new DOMException("Transcription cancelled.", "AbortError");
  }

  const worker = getWhisperWorker();
  const requestId = nextRequestId;
  nextRequestId += 1;

  return new Promise<LocalWhisperResult>((resolve, reject) => {
    const cleanup = (): void => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      input.signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = (): void => {
      cleanup();
      resetWhisperWorker();
      reject(new DOMException("Transcription cancelled.", "AbortError"));
    };

    const onError = (event: ErrorEvent): void => {
      cleanup();
      resetWhisperWorker();
      reject(new Error(event.message || "Whisper Small worker crashed."));
    };

    const onMessage = (event: MessageEvent<WorkerIncoming>): void => {
      const message = event.data;
      if (!message || message.requestId !== requestId) return;
      if (message.type === "progress") {
        input.onProgress?.({
          stage: message.stage,
          percent: message.percent,
          detail: message.detail,
          device: message.device
        });
        return;
      }
      if (message.type === "error") {
        cleanup();
        reject(new Error(message.message));
        return;
      }
      cleanup();
      const lines = whisperChunksToVoiceLines({
        sessionId: input.sessionId,
        startOffsetMs: input.voice.startOffsetMs,
        durationMs: input.voice.durationMs,
        chunks: message.chunks,
        text: message.text,
        baseVoice: input.voice
      });
      const language =
        input.languageMode === "vi"
          ? "vi-VN"
          : input.languageMode === "en"
            ? "en-US"
            : "mul";
      resolve({
        device: message.device,
        model: message.model,
        lines,
        language
      });
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    input.signal?.addEventListener("abort", onAbort, { once: true });

    worker.postMessage(
      {
        type: "transcribe",
        requestId,
        pcm,
        language: input.languageMode
      },
      [pcm.buffer]
    );
  });
}
