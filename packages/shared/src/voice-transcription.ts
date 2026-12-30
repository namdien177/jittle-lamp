import { z } from "zod/v4";

import { voiceLevelsPerSecond, voiceLineSchema } from "./voice";

// Server-side BYOK voice transcription contracts (OpenAI first, reactive model selection,
// automatic only for recordings with voice strictly under 5 minutes) and browser-side
// Whisper Small persistence contracts.

export const MAX_AUTO_VOICE_DURATION_SECONDS = 300;
export const MAX_AUTO_VOICE_DURATION_MS = MAX_AUTO_VOICE_DURATION_SECONDS * 1_000;
export const MAX_MANUAL_VOICE_DURATION_SECONDS = 600;
export const MAX_MANUAL_VOICE_DURATION_MS = MAX_MANUAL_VOICE_DURATION_SECONDS * 1_000;

export const voiceTranscriptionProviderSchema = z.enum(["openai"]);
export type VoiceTranscriptionProvider = z.infer<typeof voiceTranscriptionProviderSchema>;

export const voiceTranscriptionLanguageModeSchema = z.enum(["auto", "en-vi", "en", "vi"]);
export type VoiceTranscriptionLanguageMode = z.infer<typeof voiceTranscriptionLanguageModeSchema>;

export const voiceTranscriptionTimestampModeSchema = z.enum(["native", "chunked"]);
export type VoiceTranscriptionTimestampMode = z.infer<typeof voiceTranscriptionTimestampModeSchema>;

export const voiceTranscriptionModelOptionSchema = z.object({
  id: z.string().min(1),
  modelId: z.string().min(1),
  provider: voiceTranscriptionProviderSchema,
  label: z.string().min(1),
  description: z.string().min(1),
  timestamps: voiceTranscriptionTimestampModeSchema,
  supportsPrompt: z.boolean(),
  estimatedUsdPerMinute: z.number().nonnegative(),
  available: z.boolean(),
  recommended: z.boolean()
});
export type VoiceTranscriptionModelOption = z.infer<typeof voiceTranscriptionModelOptionSchema>;

export const voiceTranscriptionModelsResponseSchema = z.object({
  provider: voiceTranscriptionProviderSchema,
  source: z.enum(["live", "fallback"]),
  accountConfigured: z.boolean(),
  recommendedModelId: z.string().min(1),
  fetchedAt: z.number().int(),
  warning: z.string().nullable().default(null),
  models: z.array(voiceTranscriptionModelOptionSchema)
});
export type VoiceTranscriptionModelsResponse = z.infer<typeof voiceTranscriptionModelsResponseSchema>;

export const voiceTranscriptionUsageSummarySchema = z.object({
  todayUsd: z.number().nonnegative(),
  monthUsd: z.number().nonnegative(),
  todayJobs: z.number().int().nonnegative(),
  monthMinutes: z.number().nonnegative()
});
export type VoiceTranscriptionUsageSummary = z.infer<typeof voiceTranscriptionUsageSummarySchema>;

export const voiceTranscriptionSettingsSchema = z.object({
  enabled: z.boolean(),
  autoTranscribe: z.boolean(),
  provider: voiceTranscriptionProviderSchema,
  // "auto" lets the server reactively pick the best live model on the org's key,
  // or an explicit model id like "openai/gpt-4o-mini-transcribe".
  model: z.string().trim().min(1).max(120),
  languageMode: voiceTranscriptionLanguageModeSchema,
  maxAutoDurationSeconds: z.number().int().min(10).max(MAX_AUTO_VOICE_DURATION_SECONDS),
  dailyBudgetUsd: z.number().nonnegative().nullable(),
  monthlyBudgetUsd: z.number().nonnegative().nullable(),
  dailyMaxJobs: z.number().int().min(1).max(10_000).nullable(),
  usage: voiceTranscriptionUsageSummarySchema,
  accountStatus: z.object({
    configured: z.boolean(),
    usable: z.number().int().nonnegative(),
    total: z.number().int().nonnegative()
  })
});
export type VoiceTranscriptionSettings = z.infer<typeof voiceTranscriptionSettingsSchema>;

export const updateVoiceTranscriptionSettingsRequestSchema = z.object({
  enabled: z.boolean(),
  autoTranscribe: z.boolean().default(true),
  provider: voiceTranscriptionProviderSchema.default("openai"),
  model: z.string().trim().min(1).max(120).default("auto"),
  languageMode: voiceTranscriptionLanguageModeSchema.default("en-vi"),
  maxAutoDurationSeconds: z.number().int().min(10).max(MAX_AUTO_VOICE_DURATION_SECONDS).default(MAX_AUTO_VOICE_DURATION_SECONDS),
  dailyBudgetUsd: z.number().nonnegative().max(10_000).nullable().default(1),
  monthlyBudgetUsd: z.number().nonnegative().max(100_000).nullable().default(10),
  dailyMaxJobs: z.number().int().min(1).max(10_000).nullable().default(50)
});
export type UpdateVoiceTranscriptionSettingsRequest = z.infer<typeof updateVoiceTranscriptionSettingsRequestSchema>;

export const voiceTranscriptionJobStatusSchema = z.enum(["queued", "running", "succeeded", "failed", "skipped"]);
export type VoiceTranscriptionJobStatus = z.infer<typeof voiceTranscriptionJobStatusSchema>;

export const voiceTranscriptionTriggerSchema = z.enum(["auto", "manual"]);
export type VoiceTranscriptionTrigger = z.infer<typeof voiceTranscriptionTriggerSchema>;

export const voiceTranscriptionJobSchema = z.object({
  id: z.string().min(1),
  evidenceId: z.string().min(1),
  trigger: voiceTranscriptionTriggerSchema,
  status: voiceTranscriptionJobStatusSchema,
  provider: z.string().nullable(),
  requestedModel: z.string().min(1),
  resolvedModel: z.string().nullable(),
  audioDurationMs: z.number().int().nonnegative(),
  billedDurationMs: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  lineCount: z.number().int().nonnegative().nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.number().int(),
  startedAt: z.number().int().nullable(),
  finishedAt: z.number().int().nullable()
});
export type VoiceTranscriptionJob = z.infer<typeof voiceTranscriptionJobSchema>;

export const evidenceVoiceTranscriptionStateSchema = z.object({
  hasVoice: z.boolean(),
  serverEnabled: z.boolean(),
  autoTranscribe: z.boolean(),
  accountConfigured: z.boolean(),
  configuredModel: z.string().min(1),
  maxAutoDurationSeconds: z.number().int().positive(),
  canTrigger: z.boolean(),
  latestJob: voiceTranscriptionJobSchema.nullable()
});
export type EvidenceVoiceTranscriptionState = z.infer<typeof evidenceVoiceTranscriptionStateSchema>;

export const triggerVoiceTranscriptionRequestSchema = z.object({
  model: z.string().trim().min(1).max(120).optional(),
  languageMode: voiceTranscriptionLanguageModeSchema.optional(),
  force: z.boolean().optional()
});
export type TriggerVoiceTranscriptionRequest = z.infer<typeof triggerVoiceTranscriptionRequestSchema>;

export const saveBrowserVoiceTranscriptRequestSchema = z.object({
  lines: z.array(voiceLineSchema).max(5_000),
  language: z.string().min(2).max(35).nullable().default(null),
  model: z.string().trim().min(1).max(120).default("onnx-community/whisper-small")
});
export type SaveBrowserVoiceTranscriptRequest = z.infer<typeof saveBrowserVoiceTranscriptRequestSchema>;

export const saveBrowserVoiceTranscriptResponseSchema = z.object({
  evidenceId: z.string().min(1),
  lineCount: z.number().int().nonnegative(),
  source: z.literal("browser-whisper"),
  model: z.string().min(1),
  updatedAt: z.number().int()
});
export type SaveBrowserVoiceTranscriptResponse = z.infer<typeof saveBrowserVoiceTranscriptResponseSchema>;

// ---------------------------------------------------------------------------------------------
// OpenAI transcription model catalog & reactive selection
// ---------------------------------------------------------------------------------------------

type OpenAiTranscriptionSpec = {
  match: RegExp;
  label: string;
  description: string;
  timestamps: VoiceTranscriptionTimestampMode;
  supportsPrompt: boolean;
  estimatedUsdPerMinute: number;
  priority: number;
};

// Ordered by preference for bilingual English + Vietnamese recordings with subtitle timing.
const openAiTranscriptionSpecs: readonly OpenAiTranscriptionSpec[] = [
  {
    match: /^gpt-transcribe(?:-\d{4}-\d{2}-\d{2})?$/,
    label: "GPT Transcribe",
    description: "Unified OpenAI transcription model with strong English + Vietnamese code-switching and glossary prompts.",
    timestamps: "chunked",
    supportsPrompt: true,
    estimatedUsdPerMinute: 0.0045,
    priority: 100
  },
  {
    match: /^gpt-4o-mini-transcribe(?:-\d{4}-\d{2}-\d{2})?$/,
    label: "GPT-4o Mini Transcribe",
    description: "Fast, low-cost multilingual transcription (~$0.003/min) with strong English + Vietnamese code-switching and glossary prompts.",
    timestamps: "chunked",
    supportsPrompt: true,
    estimatedUsdPerMinute: 0.003,
    priority: 95
  },
  {
    match: /^gpt-4o-transcribe(?:-\d{4}-\d{2}-\d{2})?$/,
    label: "GPT-4o Transcribe",
    description: "Higher-accuracy multilingual model for accents, noise and mixed English + Vietnamese speech.",
    timestamps: "chunked",
    supportsPrompt: true,
    estimatedUsdPerMinute: 0.006,
    priority: 90
  },
  {
    match: /^gpt-4o-transcribe-diarize(?:-\d{4}-\d{2}-\d{2})?$/,
    label: "GPT-4o Transcribe Diarize",
    description: "Native segment timestamps and speaker separation in one API call.",
    timestamps: "native",
    supportsPrompt: false,
    estimatedUsdPerMinute: 0.006,
    priority: 85
  },
  {
    match: /^whisper-1$/,
    label: "Whisper 1",
    description: "Legacy Whisper with native segment timestamps and prompt hints; reliable fallback.",
    timestamps: "native",
    supportsPrompt: true,
    estimatedUsdPerMinute: 0.006,
    priority: 60
  }
];

export const defaultOpenAiTranscriptionModelIds = [
  "gpt-4o-mini-transcribe",
  "gpt-4o-transcribe",
  "gpt-4o-transcribe-diarize",
  "whisper-1"
] as const;

export function isOpenAiTranscriptionModelId(rawModelId: string): boolean {
  const modelId = stripOpenAiPrefix(rawModelId);
  if (!modelId || modelId.includes("realtime") || modelId.includes("tts")) return false;
  if (openAiTranscriptionSpecs.some((spec) => spec.match.test(modelId))) return true;
  return /(?:^|-)transcribe(?:$|-)|^whisper-/.test(modelId);
}

export function stripOpenAiPrefix(id: string): string {
  const trimmed = id.trim();
  return trimmed.startsWith("openai/") ? trimmed.slice("openai/".length) : trimmed;
}

export function normalizeOpenAiVoiceModelId(id: string): string {
  const trimmed = id.trim();
  if (trimmed === "auto") return "auto";
  const bare = stripOpenAiPrefix(trimmed);
  return `openai/${bare}`;
}

export function voiceModelIdProblem(id: string): string | null {
  const trimmed = id.trim();
  if (!trimmed) return "Choose a transcription model or auto.";
  if (trimmed === "auto") return null;
  if (trimmed.includes("/")) {
    const [prefix, ...rest] = trimmed.split("/");
    if (prefix !== "openai") return 'Only OpenAI models ("openai/...") or "auto" are supported for server voice transcription.';
    const bare = rest.join("/").trim();
    if (!bare) return "Enter an OpenAI transcription model id after openai/.";
    if (!isOpenAiTranscriptionModelId(bare)) {
      return `"${bare}" does not look like an OpenAI audio transcription model (for example gpt-4o-mini-transcribe or whisper-1).`;
    }
    return null;
  }
  if (!isOpenAiTranscriptionModelId(trimmed)) {
    return `"${trimmed}" does not look like an OpenAI audio transcription model.`;
  }
  return null;
}

export function classifyOpenAiTranscriptionModel(
  rawModelId: string,
  options: { available: boolean }
): VoiceTranscriptionModelOption & { priority: number } {
  const modelId = stripOpenAiPrefix(rawModelId);
  const spec = openAiTranscriptionSpecs.find((entry) => entry.match.test(modelId));
  const isDated = /-\d{4}-\d{2}-\d{2}$/.test(modelId);
  // Prefer canonical aliases over dated snapshots when ranking equal families.
  const priority = (spec?.priority ?? 70) - (isDated ? 2 : 0);
  const label = spec
    ? isDated
      ? `${spec.label} (${modelId.slice(-10)})`
      : spec.label
    : modelId;
  return {
    id: `openai/${modelId}`,
    modelId,
    provider: "openai",
    label,
    description: spec?.description ?? "OpenAI audio transcription model discovered on this account.",
    timestamps: spec?.timestamps ?? "chunked",
    supportsPrompt: spec?.supportsPrompt ?? true,
    estimatedUsdPerMinute: spec?.estimatedUsdPerMinute ?? 0.006,
    available: options.available,
    recommended: false,
    priority
  };
}

/** Builds the ranked model list from live OpenAI model ids (or curated defaults when offline). */
export function buildOpenAiTranscriptionCatalog(liveModelIds: readonly string[] | null): {
  source: "live" | "fallback";
  recommendedModelId: string;
  models: VoiceTranscriptionModelOption[];
} {
  const live = (liveModelIds ?? []).map(stripOpenAiPrefix).filter(isOpenAiTranscriptionModelId);
  const uniqueLive = [...new Set(live)];
  const source: "live" | "fallback" = uniqueLive.length > 0 ? "live" : "fallback";
  const ids = source === "live" ? uniqueLive : [...defaultOpenAiTranscriptionModelIds];

  const ranked = ids
    .map((modelId) => classifyOpenAiTranscriptionModel(modelId, { available: source === "live" }))
    .sort((a, b) => b.priority - a.priority || a.modelId.localeCompare(b.modelId));

  const topId = ranked[0]?.id ?? "openai/gpt-4o-mini-transcribe";
  const models: VoiceTranscriptionModelOption[] = ranked.map(({ priority: _priority, ...option }) => ({
    ...option,
    recommended: option.id === topId
  }));
  return { source, recommendedModelId: topId, models };
}

/** Ordered failover list for reactive selection (`auto`) or an explicit model pick. */
export function resolveReactiveOpenAiModelOrder(input: {
  requestedModel: string;
  catalog: readonly VoiceTranscriptionModelOption[];
  preferNativeTimestamps?: boolean;
}): VoiceTranscriptionModelOption[] {
  const base =
    input.catalog.length > 0
      ? [...input.catalog]
      : buildOpenAiTranscriptionCatalog(null).models;

  if (input.requestedModel !== "auto") {
    const normalized = normalizeOpenAiVoiceModelId(input.requestedModel);
    const matched = base.find((option) => option.id === normalized);
    const primary =
      matched ??
      (() => {
        const { priority: _priority, ...option } = classifyOpenAiTranscriptionModel(normalized, { available: false });
        return option;
      })();
    // Explicit pick first; keep remaining catalog models only as secondary reference if needed.
    return [primary];
  }

  if (!input.preferNativeTimestamps) return base;
  return [
    ...base.filter((option) => option.timestamps === "native"),
    ...base.filter((option) => option.timestamps !== "native")
  ];
}

export function estimateVoiceTranscriptionCostUsd(durationMs: number, usdPerMinute: number): number {
  if (durationMs <= 0 || usdPerMinute <= 0) return 0;
  // Minimum 1 second billed estimate, rounded to 6 decimal places like test-run spend.
  const minutes = Math.max(1_000, durationMs) / 60_000;
  return Math.round(minutes * usdPerMinute * 1_000_000) / 1_000_000;
}

// ---------------------------------------------------------------------------------------------
// Silence-aware speech windowing from `voice.levels` (10 Hz loudness envelope)
// ---------------------------------------------------------------------------------------------

export type VoiceSpeechWindow = {
  startMs: number;
  endMs: number;
};

/**
 * Splits a voice recording into natural speech windows using its 10 Hz loudness array.
 * Dead silence is skipped (reducing API cost and hallucination) and each window stays
 * short enough that chunked transcription models still produce crisp subtitle timing.
 */
export function findVoiceSpeechWindows(
  levels: readonly number[],
  durationMs: number,
  options: {
    silenceThreshold?: number;
    minSilenceGapMs?: number;
    padMs?: number;
    targetWindowMs?: number;
    maxWindowMs?: number;
  } = {}
): VoiceSpeechWindow[] {
  const safeDuration = Math.max(0, Math.round(durationMs));
  if (safeDuration === 0) return [];

  const stepMs = Math.round(1_000 / voiceLevelsPerSecond);
  if (levels.length === 0) {
    return splitFixedWindows(0, safeDuration, options.maxWindowMs ?? 25_000);
  }

  const threshold = options.silenceThreshold ?? 4;
  const minSilenceGapMs = options.minSilenceGapMs ?? 450;
  const padMs = options.padMs ?? 250;
  const targetWindowMs = options.targetWindowMs ?? 15_000;
  const maxWindowMs = options.maxWindowMs ?? 25_000;

  // Step 1: contiguous active-speech spans.
  const rawSpans: VoiceSpeechWindow[] = [];
  let activeStart: number | null = null;
  let silentSince: number | null = null;

  for (let index = 0; index < levels.length; index += 1) {
    const atMs = index * stepMs;
    const isAudible = (levels[index] ?? 0) >= threshold;
    if (isAudible) {
      activeStart ??= atMs;
      silentSince = null;
      continue;
    }
    if (activeStart === null) continue;
    silentSince ??= atMs;
    if (atMs - silentSince >= minSilenceGapMs) {
      rawSpans.push({
        startMs: Math.max(0, activeStart - padMs),
        endMs: Math.min(safeDuration, silentSince + padMs)
      });
      activeStart = null;
      silentSince = null;
    }
  }
  if (activeStart !== null) {
    const endAt = silentSince ?? Math.min(safeDuration, levels.length * stepMs);
    rawSpans.push({
      startMs: Math.max(0, activeStart - padMs),
      endMs: Math.min(safeDuration, endAt + padMs)
    });
  }

  if (rawSpans.length === 0) {
    return [];
  }

  // Step 2: merge adjacent spans up to targetWindowMs and split any very long uninterrupted speech.
  const merged: VoiceSpeechWindow[] = [];
  for (const span of rawSpans) {
    const previous = merged.at(-1);
    if (previous && span.startMs - previous.endMs <= 1_200 && span.endMs - previous.startMs <= targetWindowMs) {
      previous.endMs = Math.max(previous.endMs, span.endMs);
      continue;
    }
    merged.push({ ...span });
  }

  const finalWindows: VoiceSpeechWindow[] = [];
  for (const span of merged) {
    if (span.endMs - span.startMs <= maxWindowMs) {
      finalWindows.push(span);
    } else {
      finalWindows.push(...splitFixedWindows(span.startMs, span.endMs, maxWindowMs));
    }
  }
  return finalWindows;
}

function splitFixedWindows(startMs: number, endMs: number, maxWindowMs: number): VoiceSpeechWindow[] {
  const windows: VoiceSpeechWindow[] = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const next = Math.min(endMs, cursor + maxWindowMs);
    windows.push({ startMs: cursor, endMs: next });
    cursor = next;
  }
  return windows;
}
