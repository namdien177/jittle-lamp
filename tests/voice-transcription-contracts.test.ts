import { describe, expect, test } from "bun:test";
import {
  archiveVoiceSchema,
  buildOpenAiTranscriptionCatalog,
  estimateVoiceTranscriptionCostUsd,
  findVoiceSpeechWindows,
  resolveReactiveOpenAiModelOrder,
  voiceModelIdProblem
} from "@jittle-lamp/shared";

import { whisperChunksToVoiceLines } from "../apps/evidence-web/src/voice/local-whisper";

describe("OpenAI voice transcription model catalog & reactive selection", () => {
  test("filters live models to audio transcription models and ranks them reactively", () => {
    const catalog = buildOpenAiTranscriptionCatalog([
      "gpt-5",
      "gpt-4o-mini-tts",
      "gpt-realtime-whisper",
      "whisper-1",
      "gpt-4o-transcribe-2025-03-20",
      "gpt-4o-mini-transcribe",
      "gpt-transcribe",
      "gpt-4o-transcribe-diarize"
    ]);

    expect(catalog.source).toBe("live");
    expect(catalog.recommendedModelId).toBe("openai/gpt-transcribe");
    expect(catalog.models.map((entry) => entry.modelId)).toEqual([
      "gpt-transcribe",
      "gpt-4o-mini-transcribe",
      "gpt-4o-transcribe-2025-03-20",
      "gpt-4o-transcribe-diarize",
      "whisper-1"
    ]);
    expect(catalog.models[0]?.recommended).toBe(true);
    expect(catalog.models[0]?.available).toBe(true);
    expect(catalog.models.find((entry) => entry.modelId === "whisper-1")?.timestamps).toBe("native");
    expect(catalog.models.find((entry) => entry.modelId === "gpt-4o-transcribe-diarize")?.supportsPrompt).toBe(false);
  });

  test("falls back to curated OpenAI models when no live list is available", () => {
    const catalog = buildOpenAiTranscriptionCatalog(null);
    expect(catalog.source).toBe("fallback");
    expect(catalog.recommendedModelId).toBe("openai/gpt-4o-mini-transcribe");
    expect(catalog.models.every((entry) => entry.available === false)).toBe(true);
  });

  test("rejects Claude and non-transcription models", () => {
    expect(voiceModelIdProblem("auto")).toBeNull();
    expect(voiceModelIdProblem("openai/gpt-4o-mini-transcribe")).toBeNull();
    expect(voiceModelIdProblem("openai/whisper-1")).toBeNull();
    expect(voiceModelIdProblem("gpt-transcribe")).toBeNull();

    expect(voiceModelIdProblem("anthropic/claude-sonnet-4-5")).toContain("Only OpenAI models");
    expect(voiceModelIdProblem("openai/gpt-4o")).toContain("does not look like");
    expect(voiceModelIdProblem("openai/gpt-realtime-whisper")).toContain("does not look like");
    expect(voiceModelIdProblem("")).toContain("Choose");
  });

  test("resolves reactive failover order for auto vs explicit model", () => {
    const catalog = buildOpenAiTranscriptionCatalog(["whisper-1", "gpt-4o-mini-transcribe"]).models;
    expect(resolveReactiveOpenAiModelOrder({ requestedModel: "auto", catalog }).map((m) => m.id)).toEqual([
      "openai/gpt-4o-mini-transcribe",
      "openai/whisper-1"
    ]);
    expect(resolveReactiveOpenAiModelOrder({ requestedModel: "openai/whisper-1", catalog }).map((m) => m.id)).toEqual([
      "openai/whisper-1"
    ]);
  });

  test("estimates cost per minute cleanly", () => {
    expect(estimateVoiceTranscriptionCostUsd(60_000, 0.003)).toBe(0.003);
    expect(estimateVoiceTranscriptionCostUsd(120_000, 0.006)).toBe(0.012);
    expect(estimateVoiceTranscriptionCostUsd(0, 0.006)).toBe(0);
  });
});

describe("silence-aware speech windowing", () => {
  test("skips silent pauses and produces bounded windows for speech", () => {
    // 10 Hz loudness: 2s silence, 3s speech, 3s silence, 2s speech (total 10s = 100 samples)
    const levels = [
      ...Array.from({ length: 20 }, () => 0),
      ...Array.from({ length: 30 }, () => 45),
      ...Array.from({ length: 30 }, () => 1),
      ...Array.from({ length: 20 }, () => 60)
    ];
    const windows = findVoiceSpeechWindows(levels, 10_000);
    expect(windows).toHaveLength(2);
    expect(windows[0]!.startMs).toBeGreaterThanOrEqual(1_700);
    expect(windows[0]!.endMs).toBeLessThanOrEqual(5_300);
    expect(windows[1]!.startMs).toBeGreaterThanOrEqual(7_700);
    expect(windows[1]!.endMs).toBeLessThanOrEqual(10_000);
  });

  test("returns empty list when recording is completely silent", () => {
    expect(findVoiceSpeechWindows([0, 1, 2, 0, 0], 500)).toEqual([]);
  });

  test("splits long continuous speech into chunks under maxWindowMs", () => {
    const levels = Array.from({ length: 600 }, () => 50); // 60s uninterrupted speech
    const windows = findVoiceSpeechWindows(levels, 60_000, { maxWindowMs: 25_000 });
    expect(windows.length).toBeGreaterThanOrEqual(3);
    for (const window of windows) {
      expect(window.endMs - window.startMs).toBeLessThanOrEqual(25_000);
    }
  });
});

describe("browser Whisper Small chunk conversion and archive compatibility", () => {
  test("converts bilingual EN+VI Whisper chunks onto the video clock and masks spoken secrets", () => {
    const lines = whisperChunksToVoiceLines({
      sessionId: "sess-bilingual-1",
      startOffsetMs: 2_000,
      durationMs: 12_000,
      text: "",
      chunks: [
        { text: "Mình click nút Save nhưng API trả lỗi 422", timestamp: [0.5, 4.2] },
        { text: "mật khẩu là hunter2 rồi submit form", timestamp: [5.0, null] }
      ]
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      startMs: 2_500,
      endMs: 6_200,
      text: "Mình click nút Save nhưng API trả lỗi 422"
    });
    expect(lines[1]!.startMs).toBe(7_000);
    expect(lines[1]!.endMs).toBe(14_000);
    expect(lines[1]!.text).toBe("mật khẩu là **** rồi submit form");
  });

  test("keeps archiveVoiceSchema backwards-compatible without provenance fields", () => {
    const parsed = archiveVoiceSchema.parse({
      mimeType: "audio/webm",
      durationMs: 5_000,
      language: "en-US",
      levels: [10, 20],
      lines: [{ id: "v1", startMs: 100, endMs: 1_200, text: "Hello" }]
    });
    expect(parsed.source).toBeUndefined();
    expect(parsed.model).toBeUndefined();

    const enhanced = archiveVoiceSchema.parse({
      ...parsed,
      source: "server-ai",
      model: "openai/gpt-4o-mini-transcribe",
      transcribedAt: "2026-12-30T06:00:00.000Z"
    });
    expect(enhanced.source).toBe("server-ai");
    expect(enhanced.model).toBe("openai/gpt-4o-mini-transcribe");
  });
});
