import {
  maskVoice,
  splitPhraseIntoLines,
  type ArchiveVoice,
  type VoiceLine
} from "./voice";
import { generateArchiveEntryId, type SessionArchive } from "./session";

// Shared TinyASR (Apache 2.0) catalog, Cache Storage fetcher, WebAssembly host wrapper,
// context-bias builder, and word-to-subtitle timing helpers used by both apps/extension
// (live streaming + second pass) and apps/evidence-web (lazy viewer re-transcription).

export const TINYASR_HF_MODEL_BASE_URL =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";
export const TINYASR_CACHE_NAME = "jittle-lamp-tinyasr-v1";
export const TINYASR_SAMPLE_RATE = 16_000;
export const TINYASR_VAD_FILE = "silero_vad.onnx.gz";
export const TINYASR_LID_FILE = "tinylid.bin.gz";
export const TINYASR_BILINGUAL_EN_VI = "en-vi";
export const TINYASR_AUTO = "auto";
export const TINYASR_DEFAULT_BEAM = 4;

export type TinyAsrLanguageOption = Readonly<{
  /** Stored in extension voice settings ("auto", "en-vi", or BCP-47). */
  code: string;
  /** Human-readable label shown in setup / viewer dropdowns. */
  name: string;
  /** TinyASR model language code ("vi", "en", ...) or "auto" / "auto-en-vi" for tinylid routing. */
  tinyasrLang: string;
  /** Primary compressed `.tzf.gz` file name on Hugging Face. */
  modelFile: string;
  /** Optional secondary `.tzf.gz` file for bilingual EN + VI auto-switching. */
  secondaryModelFile?: string;
  /** Approximate download size (MB) of all required files for first-time setup copy. */
  approxMb: number;
  /** BCP-47 tag saved to `archive.voice.language`. */
  bcp47: string;
}>;

export const TINYASR_LANGUAGE_OPTIONS: readonly TinyAsrLanguageOption[] = [
  {
    code: "auto",
    name: "Auto-detect language",
    tinyasrLang: "auto",
    modelFile: "en-ru-uk.tzf.gz",
    approxMb: 40,
    bcp47: "mul"
  },
  {
    code: "en-vi",
    name: "English + Tiếng Việt (Auto)",
    tinyasrLang: "auto-en-vi",
    modelFile: "vi.tzf.gz",
    secondaryModelFile: "en-ru-uk.tzf.gz",
    approxMb: 74,
    bcp47: "mul"
  },
  {
    code: "vi-VN",
    name: "Tiếng Việt (+ English)",
    tinyasrLang: "vi",
    modelFile: "vi.tzf.gz",
    approxMb: 37,
    bcp47: "vi-VN"
  },
  {
    code: "en-US",
    name: "English",
    tinyasrLang: "en",
    modelFile: "en-ru-uk.tzf.gz",
    approxMb: 35,
    bcp47: "en-US"
  },
  { code: "zh-CN", name: "中文（简体）", tinyasrLang: "zh-Hans", modelFile: "zh.tzf.gz", approxMb: 39, bcp47: "zh-CN" },
  { code: "zh-TW", name: "中文（繁體）", tinyasrLang: "zh-Hant", modelFile: "zh.tzf.gz", approxMb: 39, bcp47: "zh-TW" },
  { code: "ja-JP", name: "日本語", tinyasrLang: "ja", modelFile: "ja.tzf.gz", approxMb: 41, bcp47: "ja-JP" },
  { code: "ko-KR", name: "한국어", tinyasrLang: "ko", modelFile: "ko.tzf.gz", approxMb: 40, bcp47: "ko-KR" },
  { code: "th-TH", name: "ไทย", tinyasrLang: "th", modelFile: "th-lo.tzf.gz", approxMb: 39, bcp47: "th-TH" },
  { code: "id-ID", name: "Bahasa Indonesia", tinyasrLang: "id", modelFile: "id-ms.tzf.gz", approxMb: 33, bcp47: "id-ID" },
  { code: "hi-IN", name: "हिन्दी", tinyasrLang: "hi", modelFile: "hi-mr-ur.tzf.gz", approxMb: 34, bcp47: "hi-IN" },
  { code: "de-DE", name: "Deutsch", tinyasrLang: "de", modelFile: "fr-de.tzf.gz", approxMb: 34, bcp47: "de-DE" },
  { code: "fr-FR", name: "Français", tinyasrLang: "fr", modelFile: "fr-de.tzf.gz", approxMb: 34, bcp47: "fr-FR" },
  { code: "es-ES", name: "Español", tinyasrLang: "es", modelFile: "en-es-it-pt.tzf.gz", approxMb: 34, bcp47: "es-ES" },
  { code: "it-IT", name: "Italiano", tinyasrLang: "it", modelFile: "en-es-it-pt.tzf.gz", approxMb: 34, bcp47: "it-IT" },
  { code: "pt-BR", name: "Português (Brasil)", tinyasrLang: "pt", modelFile: "en-es-it-pt.tzf.gz", approxMb: 34, bcp47: "pt-BR" },
  { code: "pl-PL", name: "Polski", tinyasrLang: "pl", modelFile: "pl-cs-sk.tzf.gz", approxMb: 34, bcp47: "pl-PL" },
  { code: "ru-RU", name: "Русский", tinyasrLang: "ru", modelFile: "en-ru-uk.tzf.gz", approxMb: 35, bcp47: "ru-RU" },
  { code: "tr-TR", name: "Türkçe", tinyasrLang: "tr", modelFile: "tr-az.tzf.gz", approxMb: 33, bcp47: "tr-TR" }
] as const;

const TINYASR_AUTO_CANDIDATES = TINYASR_LANGUAGE_OPTIONS.filter(
  (opt) => opt.tinyasrLang !== "auto" && opt.tinyasrLang !== "auto-en-vi"
);

export function resolveTinyAsrOption(code: string | null | undefined): TinyAsrLanguageOption | null {
  if (!code) return null;
  const trimmed = code.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "auto") {
    return TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.code === "auto") ?? null;
  }
  if (trimmed === "en-vi" || trimmed === "mul") {
    return TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.code === "en-vi") ?? null;
  }
  const exact = TINYASR_LANGUAGE_OPTIONS.find(
    (entry) => entry.code.toLowerCase() === trimmed || entry.tinyasrLang.toLowerCase() === trimmed
  );
  if (exact) return exact;
  const base = trimmed.split("-")[0] ?? trimmed;
  if (base === "zh") {
    if (trimmed.includes("tw") || trimmed.includes("hk") || trimmed.includes("hant")) {
      return TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.code === "zh-TW") ?? null;
    }
    return TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.code === "zh-CN") ?? null;
  }
  return (
    TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.code.toLowerCase().startsWith(`${base}-`)) ??
    TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.tinyasrLang.toLowerCase() === base) ??
    null
  );
}

/** Exact compressed model files needed on disk for a chosen language code. */
export function requiredTinyAsrFilesForLanguage(
  code: string,
  starterCode?: string | null
): string[] {
  const option = resolveTinyAsrOption(code);
  if (!option) return [];
  if (option.tinyasrLang === "auto") {
    const starter = resolveTinyAsrStarterOption(starterCode);
    return [TINYASR_VAD_FILE, TINYASR_LID_FILE, starter.modelFile];
  }
  const files = [TINYASR_VAD_FILE, option.modelFile];
  if (option.tinyasrLang === "auto-en-vi") {
    files.push(TINYASR_LID_FILE);
    if (option.secondaryModelFile) files.push(option.secondaryModelFile);
  }
  return files;
}

/** Resolves a concrete starter single-language pack for "auto" mode (defaults to English). */
export function resolveTinyAsrStarterOption(preferredCode?: string | null): TinyAsrLanguageOption {
  const matched = resolveTinyAsrOption(preferredCode);
  if (matched && matched.tinyasrLang !== "auto" && matched.tinyasrLang !== "auto-en-vi") {
    return matched;
  }
  return TINYASR_LANGUAGE_OPTIONS.find((entry) => entry.code === "en-US")!;
}

/** Comma-separated tinylid candidate codes for Auto mode across supported TinyASR packs. */
export function allTinyAsrAutoCandidates(): string {
  return [...new Set(TINYASR_AUTO_CANDIDATES.map((entry) => entry.tinyasrLang))].join(",");
}

export function tinyAsrModelIdForLang(tinyasrLang: string): string {
  const normalized = tinyasrLang.trim().toLowerCase();
  if (!normalized || normalized === "auto" || normalized === "auto-en-vi") return "tinyasr/auto";
  return `tinyasr/${normalized}`;
}

export function tinyAsrBcp47ForLang(tinyasrLang: string): string {
  if (tinyasrLang === "auto" || tinyasrLang === "en-vi" || tinyasrLang === "auto-en-vi") return "mul";
  return resolveTinyAsrOption(tinyasrLang)?.bcp47 ?? tinyasrLang;
}

// ---------------------------------------------------------------------------------------------
// Relaxed SIMD detection & Cache Storage model fetching
// ---------------------------------------------------------------------------------------------

// Minimal valid WebAssembly module executing `i16x8.relaxed_dot_i8x16_i7x16_s` (0xfd 0x92 0x02),
// the relaxed-SIMD opcode TinyASR's INT4 kernels use.
const RELAXED_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
  0x03, 0x02, 0x01, 0x00,
  0x0a, 0x2b, 0x01, 0x29, 0x00,
  0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0xfd, 0x92, 0x02,
  0x0b
]);

export function canUseWasmRelaxedSimd(): boolean {
  try {
    return typeof WebAssembly !== "undefined" && WebAssembly.validate(RELAXED_SIMD_PROBE);
  } catch {
    return false;
  }
}

export async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.byteLength < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function modelFileUrl(fileName: string, baseUrl = TINYASR_HF_MODEL_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, "")}/${fileName}`;
}

async function openModelCache(): Promise<Cache | null> {
  if (typeof globalThis.caches === "undefined") return null;
  try {
    return await globalThis.caches.open(TINYASR_CACHE_NAME);
  } catch {
    return null;
  }
}

export async function isTinyAsrFileCached(
  fileName: string,
  baseUrl = TINYASR_HF_MODEL_BASE_URL
): Promise<boolean> {
  const cache = await openModelCache();
  if (!cache) return false;
  try {
    const match = await cache.match(modelFileUrl(fileName, baseUrl));
    return Boolean(match?.ok);
  } catch {
    return false;
  }
}

export async function hasCachedTinyAsrFiles(
  fileNames: readonly string[],
  baseUrl = TINYASR_HF_MODEL_BASE_URL
): Promise<boolean> {
  if (fileNames.length === 0) return false;
  const results = await Promise.all(fileNames.map((file) => isTinyAsrFileCached(file, baseUrl)));
  return results.every(Boolean);
}

/** Downloads (or reads from Cache Storage) a TinyASR model file and returns its uncompressed bytes. */
export async function fetchTinyAsrFile(
  fileName: string,
  options: {
    baseUrl?: string;
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number | null) => void;
  } = {}
): Promise<Uint8Array> {
  const url = modelFileUrl(fileName, options.baseUrl ?? TINYASR_HF_MODEL_BASE_URL);
  const cache = await openModelCache();

  if (cache) {
    try {
      const cached = await cache.match(url);
      if (cached?.ok) {
        const raw = new Uint8Array(await cached.arrayBuffer());
        options.onProgress?.(raw.byteLength, raw.byteLength);
        return gunzipBytes(raw);
      }
    } catch {
      // Cache read failed; fall through to network download.
    }
  }

  const response = await fetch(url, {
    ...(options.signal ? { signal: options.signal } : {}),
    mode: "cors"
  });
  if (!response.ok) {
    throw new Error(`Could not download ${fileName} (HTTP ${response.status}).`);
  }

  const totalHeader = Number(response.headers.get("content-length") ?? 0);
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
  let raw: Uint8Array;

  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    options.onProgress?.(0, total);
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      loaded += step.value.byteLength;
      options.onProgress?.(loaded, total);
    }
    raw = concatUint8Arrays(chunks, loaded);
  } else {
    raw = new Uint8Array(await response.arrayBuffer());
    options.onProgress?.(raw.byteLength, total ?? raw.byteLength);
  }

  if (cache) {
    try {
      const cacheCopy = new Uint8Array(raw.byteLength);
      cacheCopy.set(raw);
      await cache.put(
        url,
        new Response(cacheCopy, {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "content-length": String(cacheCopy.byteLength)
          }
        })
      );
    } catch {
      // Quota or private browsing restrictions should never block transcription.
    }
  }

  return gunzipBytes(raw);
}

function concatUint8Arrays(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Word types, subtitle grouping, context biasing & speech segmentation
// ---------------------------------------------------------------------------------------------

export type TinyAsrWord = Readonly<{
  text: string;
  start: number;
  end: number;
  join?: boolean;
}>;

export type TinyAsrSessionEvent =
  | { type: "commit"; words: TinyAsrWord[] }
  | { type: "replace"; words: TinyAsrWord[] }
  | { type: "partial"; open: TinyAsrWord[]; tail: TinyAsrWord[] }
  | { type: "eou"; at: number; p: number };

export type TinyAsrContextBias = Readonly<{
  title?: string;
  description?: string;
  caption?: string;
  score?: number;
}>;

const SENTENCE_END_PATTERN = /[.?!…。？！]$/;
const ABBREVIATION_PATTERN = /^(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)\.$/i;
const MAX_PHRASE_CHARS = 160;
const MAX_PHRASE_SECONDS = 12.0;
const PAUSE_BREAK_SECONDS = 0.7;
const MAX_LINE_LENGTH = 500;
const MAX_LINES = 5_000;

/** Joins TinyASR word tokens while respecting `join` (no leading space) and newline tokens. */
export function joinTinyAsrWords(words: readonly TinyAsrWord[]): string {
  let out = "";
  for (const word of words) {
    const token = word.text;
    if (!token) continue;
    if (token === "\n" || token === "\n\n") {
      if (out.length > 0 && !out.endsWith(" ")) out += " ";
      continue;
    }
    if (out.length > 0 && !out.endsWith(" ") && !word.join) {
      out += " ";
    }
    out += token;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Groups word-timed TinyASR outputs into clean subtitle lines on the video clock,
 * preserving exact word timestamps and masking spoken credentials/cards.
 */
export function tinyAsrWordsToVoiceLines(input: {
  sessionId: string;
  startOffsetMs: number;
  words: readonly TinyAsrWord[];
  startIndex?: number;
  baseVoice?: ArchiveVoice;
}): VoiceLine[] {
  const usable = input.words.filter((word) => {
    const trimmed = word.text.trim();
    return trimmed.length > 0 && word.text !== "\n" && word.text !== "\n\n";
  });

  const phrases: Array<{ text: string; startMs: number; endMs: number }> = [];
  let bucket: TinyAsrWord[] = [];
  let bucketChars = 0;

  const flushBucket = (): void => {
    if (bucket.length === 0) return;
    const text = joinTinyAsrWords(bucket);
    const first = bucket[0]!;
    const last = bucket[bucket.length - 1]!;
    bucket = [];
    bucketChars = 0;
    if (!text) return;
    const startMs = Math.max(0, Math.round(input.startOffsetMs + Math.max(0, first.start) * 1_000));
    const endMs = Math.max(startMs + 250, Math.round(input.startOffsetMs + Math.max(first.start, last.end) * 1_000));
    phrases.push({ text, startMs, endMs });
  };

  for (const word of usable) {
    const previous = bucket.at(-1);
    const first = bucket[0];
    if (previous && first) {
      const gapSeconds = word.start - previous.end;
      const spanSeconds = word.end - first.start;
      const nextChars = bucketChars + word.text.length + (word.join ? 0 : 1);
      if (gapSeconds >= PAUSE_BREAK_SECONDS || spanSeconds > MAX_PHRASE_SECONDS || nextChars > MAX_PHRASE_CHARS) {
        flushBucket();
      }
    }

    bucket.push(word);
    bucketChars += word.text.length + (word.join ? 0 : 1);
    const trimmedWord = word.text.trim();
    if (
      SENTENCE_END_PATTERN.test(trimmedWord) &&
      !ABBREVIATION_PATTERN.test(trimmedWord) &&
      bucket.length >= 2
    ) {
      flushBucket();
    }
  }
  flushBucket();

  const lines: VoiceLine[] = [];
  const baseIndex = input.startIndex ?? 0;

  for (const phrase of phrases) {
    const previousEnd = lines.at(-1)?.endMs ?? 0;
    const startMs = Math.max(0, phrase.startMs, previousEnd);
    const endMs = Math.max(startMs, phrase.endMs);
    for (const split of splitPhraseIntoLines({ text: phrase.text, startMs, endMs })) {
      lines.push({
        id: generateArchiveEntryId(input.sessionId, "voice", baseIndex + lines.length),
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
        durationMs: Math.max(1_000, lines.at(-1)?.endMs ?? 1_000),
        language: null,
        levels: [],
        lines
      };
  return maskVoice(draftVoice).lines;
}

const SENSITIVE_HINT_PATTERN = /password|passcode|token|secret|otp|card|cvv|@/i;

/**
 * Extracts safe visible UI/page terms from a recording archive for TinyASR shallow-fusion
 * context biasing (`tinyasr_file_set_context`). Never includes typed input values or secrets.
 */
export function buildTinyAsrContextBias(
  archive: Pick<SessionArchive, "name" | "page" | "sections">
): TinyAsrContextBias | null {
  const seen = new Set<string>();
  const labels: string[] = [];

  const addTerm = (raw: string | null | undefined): void => {
    if (!raw) return;
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (cleaned.length < 2 || cleaned.length > 48) return;
    if (SENSITIVE_HINT_PATTERN.test(cleaned)) return;
    if (/\d{5,}/.test(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    labels.push(cleaned);
  };

  addTerm(archive.page.title);
  try {
    const url = new URL(archive.page.url);
    for (const segment of url.pathname.split("/")) {
      if (/^[a-zA-Z][a-zA-Z0-9_-]{2,28}$/.test(segment)) addTerm(segment);
    }
  } catch {
    // Non-HTTP page URIs have no path segments to add.
  }

  for (const entry of archive.sections.actions) {
    if (labels.length >= 24) break;
    if (entry.payload.kind !== "interaction") continue;
    if (entry.payload.type === "click") {
      addTerm(entry.payload.target?.textPreview);
    } else if (entry.payload.type === "navigation") {
      addTerm(entry.payload.title);
    }
  }

  const title = (archive.page.title || archive.name).trim().slice(0, 100);
  const description = labels.join(", ");
  if (!title && !description) return null;
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    score: 1.3
  };
}

export type PcmSpeechSegment = Readonly<{
  startSample: number;
  endSample: number;
}>;

/**
 * Splits mono 16 kHz PCM into speech segments at natural pauses so bilingual `en-vi` file
 * mode can run `tinylid` per utterance and route English vs Vietnamese segments separately.
 */
export function splitPcmIntoSpeechSegments(
  pcm: Float32Array,
  options: {
    sampleRate?: number;
    minSilenceMs?: number;
    padMs?: number;
    minSegmentMs?: number;
    maxSegmentMs?: number;
  } = {}
): PcmSpeechSegment[] {
  if (pcm.length === 0) return [];
  const sampleRate = options.sampleRate ?? TINYASR_SAMPLE_RATE;
  const frameSamples = Math.max(1, Math.round(sampleRate * 0.02)); // 20ms frames
  const frameCount = Math.floor(pcm.length / frameSamples);
  if (frameCount === 0) return [{ startSample: 0, endSample: pcm.length }];

  const rmsValues = new Float32Array(frameCount);
  let maxRms = 0;
  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    const base = frame * frameSamples;
    for (let i = 0; i < frameSamples; i += 1) {
      const s = pcm[base + i] ?? 0;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / frameSamples);
    rmsValues[frame] = rms;
    if (rms > maxRms) maxRms = rms;
  }
  if (maxRms < 0.002) {
    return [{ startSample: 0, endSample: pcm.length }];
  }

  const threshold = Math.max(0.006, maxRms * 0.06);
  const minSilenceFrames = Math.max(1, Math.round((options.minSilenceMs ?? 750) / 20));
  const padSamples = Math.round(((options.padMs ?? 250) / 1_000) * sampleRate);
  const minSegmentSamples = Math.round(((options.minSegmentMs ?? 1_800) / 1_000) * sampleRate);
  const maxSegmentSamples = Math.round(((options.maxSegmentMs ?? 28_000) / 1_000) * sampleRate);

  const raw: PcmSpeechSegment[] = [];
  let activeStart: number | null = null;
  let silentFrames = 0;

  for (let frame = 0; frame < frameCount; frame += 1) {
    const audible = (rmsValues[frame] ?? 0) >= threshold;
    if (audible) {
      activeStart ??= frame;
      silentFrames = 0;
      continue;
    }
    if (activeStart === null) continue;
    silentFrames += 1;
    if (silentFrames >= minSilenceFrames) {
      const endFrame = frame - silentFrames + 1;
      raw.push({
        startSample: Math.max(0, activeStart * frameSamples - padSamples),
        endSample: Math.min(pcm.length, endFrame * frameSamples + padSamples)
      });
      activeStart = null;
      silentFrames = 0;
    }
  }
  if (activeStart !== null) {
    const endFrame = Math.max(activeStart + 1, frameCount - silentFrames);
    raw.push({
      startSample: Math.max(0, activeStart * frameSamples - padSamples),
      endSample: Math.min(pcm.length, endFrame * frameSamples + padSamples)
    });
  }

  if (raw.length === 0) return [{ startSample: 0, endSample: pcm.length }];

  // Merge very short fragments into adjacent utterances so tinylid always gets enough context.
  const merged: Array<{ startSample: number; endSample: number }> = [];
  for (const seg of raw) {
    const prev = merged.at(-1);
    const prevLen = prev ? prev.endSample - prev.startSample : 0;
    const segLen = seg.endSample - seg.startSample;
    const gap = prev ? seg.startSample - prev.endSample : Infinity;
    const combinedLen = prev ? seg.endSample - prev.startSample : segLen;
    if (
      prev &&
      combinedLen <= maxSegmentSamples &&
      (gap <= sampleRate * 0.4 || prevLen < minSegmentSamples || segLen < minSegmentSamples)
    ) {
      prev.endSample = Math.max(prev.endSample, seg.endSample);
      continue;
    }
    merged.push({ startSample: seg.startSample, endSample: seg.endSample });
  }

  return merged;
}

// ---------------------------------------------------------------------------------------------
// WebAssembly Engine Host (`tinyasr-relaxed.wasm` / `tinyasr.wasm`)
// ---------------------------------------------------------------------------------------------

interface TinyAsrWasmExports {
  memory: WebAssembly.Memory;
  tinyasr_version: () => number;
  tinyasr_alloc: (n: number) => number;
  tinyasr_dealloc: (p: number, n: number) => void;
  tinyasr_clock: () => number;
  tinyasr_load: (asrPtr: number, asrLen: number, vadPtr: number, vadLen: number, errPtr: number, errLen: number) => number;
  tinyasr_free: (m: number) => void;
  tinyasr_lang_count: (m: number) => number;
  tinyasr_lang: (m: number, i: number) => number;
  tinyasr_session_new: (
    m: number,
    langPtr: number,
    clockFn: number,
    beam: number,
    lowCpu: number,
    errPtr: number,
    errLen: number
  ) => number;
  tinyasr_session_set_context: (
    s: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number
  ) => void;
  tinyasr_session_push: (s: number, pcmPtr: number, n: number) => number;
  tinyasr_session_finish: (s: number) => number;
  tinyasr_session_free: (s: number) => void;
  tinyasr_file_new: (m: number, langPtr: number, beam: number, errPtr: number, errLen: number) => number;
  tinyasr_file_set_context: (
    f: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number
  ) => void;
  tinyasr_file_push: (f: number, pcmPtr: number, n: number) => void;
  tinyasr_file_finish: (f: number) => void;
  tinyasr_file_next: (f: number) => number;
  tinyasr_file_position: (f: number) => number;
  tinyasr_file_free: (f: number) => void;
  tinylid_alloc: (n: number) => number;
  tinylid_dealloc: (p: number, n: number) => void;
  tinylid_load: (ptr: number, len: number) => number;
  tinylid_free: (h: number) => void;
  tinylid_set_vad: (h: number, vadPtr: number, vadLen: number) => number;
  tinylid_detect: (
    h: number,
    pcmPtr: number,
    n: number,
    candidatesPtr: number,
    langOutPtr: number,
    langOutLen: number,
    probOutPtr: number
  ) => number;
}

export type TinyAsrLiveHandle = {
  push: (pcm: Float32Array) => TinyAsrSessionEvent[];
  finish: () => TinyAsrSessionEvent[];
  free: () => void;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const FILE_CHUNK_SAMPLES = 80_000; // 5 seconds at 16 kHz

/** Zero-dependency host wrapper around TinyASR's single-threaded WASM module. */
export class TinyAsrWasmEngine {
  private readonly ex: TinyAsrWasmExports;
  private readonly models = new Map<string, number>();
  private lidPtr = 0;
  private disposed = false;

  private constructor(ex: TinyAsrWasmExports) {
    this.ex = ex;
  }

  static create(wasmBytes: ArrayBuffer | Uint8Array): TinyAsrWasmEngine {
    const source = wasmBytes instanceof Uint8Array ? wasmBytes : new Uint8Array(wasmBytes);
    const view = new Uint8Array(source.byteLength);
    view.set(source);
    const module = new WebAssembly.Module(view);
    const instance = new WebAssembly.Instance(module, {
      env: { now: () => performance.now() / 1_000 }
    });
    return new TinyAsrWasmEngine(instance.exports as unknown as TinyAsrWasmExports);
  }

  get version(): number {
    return this.ex.tinyasr_version();
  }

  hasModel(fileKey: string): boolean {
    return this.models.has(fileKey);
  }

  hasLid(): boolean {
    return this.lidPtr !== 0;
  }

  loadModel(fileKey: string, modelBytes: Uint8Array, vadBytes: Uint8Array): void {
    this.assertAlive();
    if (this.models.has(fileKey)) return;

    const [modelPtr, modelLen] = this.allocBytes(modelBytes);
    const [vadPtr, vadLen] = this.allocBytes(vadBytes);
    const errPtr = this.ex.tinyasr_alloc(512);
    try {
      const handle = this.ex.tinyasr_load(modelPtr, modelLen, vadPtr, vadLen, errPtr, 512);
      if (!handle) {
        throw new Error(this.readCString(errPtr) || `Failed to load TinyASR model ${fileKey}.`);
      }
      this.models.set(fileKey, handle);
    } finally {
      this.ex.tinyasr_dealloc(modelPtr, modelLen);
      this.ex.tinyasr_dealloc(vadPtr, vadLen);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }
  }

  modelLanguages(fileKey: string): string[] {
    const handle = this.models.get(fileKey);
    if (!handle) return [];
    const count = this.ex.tinyasr_lang_count(handle);
    const langs: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const lang = this.readCString(this.ex.tinyasr_lang(handle, i));
      if (lang) langs.push(lang);
    }
    return langs;
  }

  loadLid(lidBytes: Uint8Array, vadBytes: Uint8Array): void {
    this.assertAlive();
    if (this.lidPtr !== 0) return;

    const lidPtr = this.ex.tinylid_alloc(lidBytes.byteLength);
    try {
      this.memBytes().set(lidBytes, lidPtr);
      const handle = this.ex.tinylid_load(lidPtr, lidBytes.byteLength);
      if (!handle) throw new Error("Failed to load tinylid language identifier.");
      const vadPtr = this.ex.tinylid_alloc(vadBytes.byteLength);
      try {
        this.memBytes().set(vadBytes, vadPtr);
        this.ex.tinylid_set_vad(handle, vadPtr, vadBytes.byteLength);
      } finally {
        this.ex.tinylid_dealloc(vadPtr, vadBytes.byteLength);
      }
      this.lidPtr = handle;
    } finally {
      this.ex.tinylid_dealloc(lidPtr, lidBytes.byteLength);
    }
  }

  detectLanguage(pcm16k: Float32Array, candidates: string): { lang: string; probability: number } | null {
    this.assertAlive();
    if (!this.lidPtr || pcm16k.length === 0) return null;

    const pcmBytes = pcm16k.length * 4;
    const pcmPtr = this.ex.tinylid_alloc(pcmBytes);
    const candEncoded = encoder.encode(`${candidates}\0`);
    const candPtr = this.ex.tinylid_alloc(candEncoded.byteLength);
    const langOutPtr = this.ex.tinylid_alloc(64);
    const probOutPtr = this.ex.tinylid_alloc(4);
    try {
      new Float32Array(this.ex.memory.buffer, pcmPtr, pcm16k.length).set(pcm16k);
      this.memBytes().set(candEncoded, candPtr);
      const rc = this.ex.tinylid_detect(
        this.lidPtr,
        pcmPtr,
        pcm16k.length,
        candPtr,
        langOutPtr,
        64,
        probOutPtr
      );
      if (rc !== 1) return null;
      const lang = this.readCString(langOutPtr);
      const probability = new Float32Array(this.ex.memory.buffer, probOutPtr, 1)[0] ?? 0;
      if (!lang) return null;
      return { lang, probability };
    } finally {
      this.ex.tinylid_dealloc(pcmPtr, pcmBytes);
      this.ex.tinylid_dealloc(candPtr, candEncoded.byteLength);
      this.ex.tinylid_dealloc(langOutPtr, 64);
      this.ex.tinylid_dealloc(probOutPtr, 4);
    }
  }

  startSession(options: {
    fileKey: string;
    lang: string;
    beam?: number;
    lowCpu?: boolean;
    context?: TinyAsrContextBias | null;
  }): TinyAsrLiveHandle {
    this.assertAlive();
    const modelHandle = this.models.get(options.fileKey);
    if (!modelHandle) throw new Error(`TinyASR model ${options.fileKey} is not loaded.`);

    const [langPtr, langLen] = this.allocCString(options.lang);
    const errPtr = this.ex.tinyasr_alloc(512);
    let sessionHandle = 0;
    try {
      sessionHandle = this.ex.tinyasr_session_new(
        modelHandle,
        langPtr,
        this.ex.tinyasr_clock(),
        options.beam ?? TINYASR_DEFAULT_BEAM,
        options.lowCpu ? 1 : 0,
        errPtr,
        512
      );
      if (!sessionHandle) {
        throw new Error(this.readCString(errPtr) || `Failed to start TinyASR session for "${options.lang}".`);
      }
    } finally {
      this.ex.tinyasr_dealloc(langPtr, langLen);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }

    if (options.context) {
      this.applyContext(
        (titlePtr, descPtr, captionPtr, score) =>
          this.ex.tinyasr_session_set_context(sessionHandle, titlePtr, descPtr, captionPtr, score),
        options.context
      );
    }

    let freed = false;
    return {
      push: (pcm: Float32Array): TinyAsrSessionEvent[] => {
        if (freed || pcm.length === 0) return [];
        const ptr = this.withPcm(pcm, (pcmPtr) => this.ex.tinyasr_session_push(sessionHandle, pcmPtr, pcm.length));
        return this.parseEvents(ptr);
      },
      finish: (): TinyAsrSessionEvent[] => {
        if (freed) return [];
        const ptr = this.ex.tinyasr_session_finish(sessionHandle);
        return this.parseEvents(ptr);
      },
      free: (): void => {
        if (freed) return;
        freed = true;
        this.ex.tinyasr_session_free(sessionHandle);
      }
    };
  }

  transcribeFile(options: {
    fileKey: string;
    lang: string;
    pcm: Float32Array;
    beam?: number;
    context?: TinyAsrContextBias | null;
    onProgress?: (fraction: number) => void;
  }): TinyAsrWord[] {
    this.assertAlive();
    const modelHandle = this.models.get(options.fileKey);
    if (!modelHandle) throw new Error(`TinyASR model ${options.fileKey} is not loaded.`);
    if (options.pcm.length === 0) return [];

    const [langPtr, langLen] = this.allocCString(options.lang);
    const errPtr = this.ex.tinyasr_alloc(512);
    let fileHandle = 0;
    try {
      fileHandle = this.ex.tinyasr_file_new(
        modelHandle,
        langPtr,
        options.beam ?? TINYASR_DEFAULT_BEAM,
        errPtr,
        512
      );
      if (!fileHandle) {
        throw new Error(this.readCString(errPtr) || `Failed to create TinyASR file recognizer for "${options.lang}".`);
      }
    } finally {
      this.ex.tinyasr_dealloc(langPtr, langLen);
      this.ex.tinyasr_dealloc(errPtr, 512);
    }

    if (options.context) {
      this.applyContext(
        (titlePtr, descPtr, captionPtr, score) =>
          this.ex.tinyasr_file_set_context(fileHandle, titlePtr, descPtr, captionPtr, score),
        options.context
      );
    }

    const totalSec = options.pcm.length / TINYASR_SAMPLE_RATE;
    const words: TinyAsrWord[] = [];
    const drain = (): void => {
      for (;;) {
        const ptr = this.ex.tinyasr_file_next(fileHandle);
        if (!ptr) break;
        const json = this.readCString(ptr);
        if (json) {
          const parsed = JSON.parse(json) as TinyAsrWord[];
          words.push(...parsed);
        }
        if (totalSec > 0) {
          const pos = this.ex.tinyasr_file_position(fileHandle);
          options.onProgress?.(Math.max(0, Math.min(1, pos / totalSec)));
        }
      }
    };

    try {
      for (let offset = 0; offset < options.pcm.length; offset += FILE_CHUNK_SAMPLES) {
        const slice = options.pcm.subarray(offset, Math.min(offset + FILE_CHUNK_SAMPLES, options.pcm.length));
        this.withPcm(slice, (pcmPtr) => {
          this.ex.tinyasr_file_push(fileHandle, pcmPtr, slice.length);
        });
        drain();
      }
      this.ex.tinyasr_file_finish(fileHandle);
      drain();
      options.onProgress?.(1);
      return words;
    } finally {
      this.ex.tinyasr_file_free(fileHandle);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of this.models.values()) {
      this.ex.tinyasr_free(handle);
    }
    this.models.clear();
    if (this.lidPtr !== 0) {
      this.ex.tinylid_free(this.lidPtr);
      this.lidPtr = 0;
    }
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("TinyASR engine has been disposed.");
  }

  private memBytes(): Uint8Array {
    return new Uint8Array(this.ex.memory.buffer);
  }

  private allocBytes(bytes: Uint8Array): [number, number] {
    const ptr = this.ex.tinyasr_alloc(bytes.byteLength);
    this.memBytes().set(bytes, ptr);
    return [ptr, bytes.byteLength];
  }

  private allocCString(value: string): [number, number] {
    return this.allocBytes(encoder.encode(`${value}\0`));
  }

  private readCString(ptr: number): string {
    if (!ptr) return "";
    const mem = this.memBytes();
    let end = ptr;
    while (end < mem.length && mem[end] !== 0) end += 1;
    return decoder.decode(mem.subarray(ptr, end));
  }

  private withPcm<T>(pcm: Float32Array, run: (pcmPtr: number) => T): T {
    const byteLength = pcm.length * 4;
    const ptr = this.ex.tinyasr_alloc(byteLength);
    try {
      new Float32Array(this.ex.memory.buffer, ptr, pcm.length).set(pcm);
      return run(ptr);
    } finally {
      this.ex.tinyasr_dealloc(ptr, byteLength);
    }
  }

  private parseEvents(ptr: number): TinyAsrSessionEvent[] {
    const json = this.readCString(ptr);
    if (!json) return [];
    return JSON.parse(json) as TinyAsrSessionEvent[];
  }

  private applyContext(
    setFn: (titlePtr: number, descPtr: number, captionPtr: number, score: number) => void,
    context: TinyAsrContextBias
  ): void {
    const title = context.title?.trim() ? this.allocCString(context.title.trim()) : null;
    const desc = context.description?.trim() ? this.allocCString(context.description.trim()) : null;
    const caption = context.caption?.trim() ? this.allocCString(context.caption.trim()) : null;
    try {
      setFn(title?.[0] ?? 0, desc?.[0] ?? 0, caption?.[0] ?? 0, context.score ?? 1.3);
    } finally {
      if (title) this.ex.tinyasr_dealloc(title[0], title[1]);
      if (desc) this.ex.tinyasr_dealloc(desc[0], desc[1]);
      if (caption) this.ex.tinyasr_dealloc(caption[0], caption[1]);
    }
  }
}
