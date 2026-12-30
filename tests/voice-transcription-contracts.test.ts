import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  archiveVoiceSchema,
  buildOpenAiTranscriptionCatalog,
  buildTinyAsrContextBias,
  estimateVoiceTranscriptionCostUsd,
  findVoiceSpeechWindows,
  canUseWasmRelaxedSimd,
  requiredTinyAsrFilesForLanguage,
  resolveReactiveOpenAiModelOrder,
  resolveTinyAsrOption,
  splitPcmIntoSpeechSegments,
  TINYASR_LID_FILE,
  TINYASR_VAD_FILE,
  TinyAsrWasmEngine,
  tinyAsrBcp47ForLang,
  tinyAsrWordsToVoiceLines,
  voiceModelIdProblem
} from "@jittle-lamp/shared";

import { normalizeArchiveVoiceLanguage } from "../apps/extension/src/voice-session";
import { describeVoice } from "../apps/evidence-web/src/evidence-viewer-content";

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

describe("TinyASR catalog, word timing, context biasing, and real WASM runtime", () => {
  test("maps auto, bilingual EN+VI, Vietnamese, English, and regional codes to TinyASR packs", () => {
    expect(resolveTinyAsrOption("auto")).toMatchObject({
      code: "auto",
      tinyasrLang: "auto"
    });
    expect(requiredTinyAsrFilesForLanguage("auto", "en-US")).toEqual([
      TINYASR_VAD_FILE,
      TINYASR_LID_FILE,
      "en-ru-uk.tzf.gz"
    ]);
    expect(requiredTinyAsrFilesForLanguage("auto", "vi-VN")).toEqual([
      TINYASR_VAD_FILE,
      TINYASR_LID_FILE,
      "vi.tzf.gz"
    ]);
    expect(resolveTinyAsrOption("en-vi")).toMatchObject({
      code: "en-vi",
      tinyasrLang: "auto-en-vi",
      modelFile: "vi.tzf.gz",
      secondaryModelFile: "en-ru-uk.tzf.gz"
    });
    expect(requiredTinyAsrFilesForLanguage("en-vi")).toEqual([
      TINYASR_VAD_FILE,
      "vi.tzf.gz",
      TINYASR_LID_FILE,
      "en-ru-uk.tzf.gz"
    ]);
    expect(requiredTinyAsrFilesForLanguage("vi-VN")).toEqual([TINYASR_VAD_FILE, "vi.tzf.gz"]);
    expect(requiredTinyAsrFilesForLanguage("en-US")).toEqual([TINYASR_VAD_FILE, "en-ru-uk.tzf.gz"]);
    expect(resolveTinyAsrOption("zh-HK")?.tinyasrLang).toBe("zh-Hant");
    expect(resolveTinyAsrOption("zh-CN")?.tinyasrLang).toBe("zh-Hans");
  });

  test("groups word-timed bilingual EN+VI words onto the video clock and masks spoken secrets", () => {
    const lines = tinyAsrWordsToVoiceLines({
      sessionId: "sess-bilingual-1",
      startOffsetMs: 2_000,
      words: [
        { text: "Mình", start: 0.5, end: 0.8 },
        { text: "click", start: 0.85, end: 1.2 },
        { text: "nút", start: 1.25, end: 1.5 },
        { text: "Save.", start: 1.55, end: 2.1 },
        { text: "Mật", start: 3.5, end: 3.8 },
        { text: "khẩu", start: 3.85, end: 4.1 },
        { text: "là", start: 4.15, end: 4.3 },
        { text: "hunter2", start: 4.35, end: 4.9 },
        { text: "rồi", start: 4.95, end: 5.2 },
        { text: "submit.", start: 5.25, end: 5.8 }
      ]
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      startMs: 2_500,
      endMs: 4_100,
      text: "Mình click nút Save."
    });
    expect(lines[1]).toMatchObject({
      startMs: 5_500,
      endMs: 7_800,
      text: "Mật khẩu là **** rồi submit."
    });
  });

  test("extracts safe UI labels for context biasing without inputs or sensitive fields", () => {
    const bias = buildTinyAsrContextBias({
      name: "Enrollment form bug",
      page: { url: "https://app.littlelives.com/enrollments/new", title: "LittleLives Enrollment" },
      sections: {
        actions: [
          {
            id: "a1",
            seq: 1,
            at: "2026-12-30T00:00:00Z",
            tags: [],
            payload: {
              kind: "interaction",
              type: "click",
              target: { tagName: "BUTTON", textPreview: "Save Enrollment", selectorAlternates: [] }
            }
          },
          {
            id: "a2",
            seq: 2,
            at: "2026-12-30T00:00:01Z",
            tags: [],
            payload: {
              kind: "interaction",
              type: "input",
              target: { tagName: "INPUT", textPreview: "Secret Typed Value", selectorAlternates: [] }
            }
          },
          {
            id: "a3",
            seq: 3,
            at: "2026-12-30T00:00:02Z",
            tags: [],
            payload: {
              kind: "interaction",
              type: "click",
              target: { tagName: "BUTTON", textPreview: "Reset Password", selectorAlternates: [] }
            }
          },
          {
            id: "a4",
            seq: 4,
            at: "2026-12-30T00:00:03Z",
            tags: [],
            payload: {
              kind: "interaction",
              type: "navigation",
              title: "LittleLives Check-in",
              url: "https://app.littlelives.com/check-in"
            }
          }
        ],
        network: [],
        console: []
      }
    });

    expect(bias?.title).toBe("LittleLives Enrollment");
    expect(bias?.description).toContain("Save Enrollment");
    expect(bias?.description).toContain("LittleLives Check-in");
    expect(bias?.description).toContain("enrollments");
    expect(bias?.description).not.toContain("Secret Typed Value");
    expect(bias?.description).not.toContain("Reset Password");
  });

  test("splits PCM around long silences for bilingual EN+VI segment routing", () => {
    const sr = 16_000;
    const pcm = new Float32Array(sr * 9); // 3s speech, 2s silence, 3s speech, 1s silence
    for (let i = 0; i < sr * 3; i += 1) {
      pcm[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.25;
      pcm[sr * 5 + i] = Math.sin((2 * Math.PI * 330 * i) / sr) * 0.25;
    }
    const segments = splitPcmIntoSpeechSegments(pcm);
    expect(segments).toHaveLength(2);
    expect(segments[0]!.startSample).toBe(0);
    expect(segments[0]!.endSample).toBeLessThan(sr * 3.5);
    expect(segments[1]!.startSample).toBeGreaterThan(sr * 4.5);
    expect(segments[1]!.endSample).toBeGreaterThan(sr * 7.8);
  });

  test("instantiates both vendored TinyASR WASM runtimes and rejects corrupt model bytes cleanly", () => {
    expect(canUseWasmRelaxedSimd()).toBe(true);
    for (const file of ["tinyasr-relaxed.wasm", "tinyasr.wasm"]) {
      const wasmBytes = readFileSync(new URL(`../assets/tinyasr/${file}`, import.meta.url));
      const engine = TinyAsrWasmEngine.create(wasmBytes);
      expect(engine.version).toBe(10);
      expect(() =>
        engine.loadModel("broken.tzf.gz", new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8]))
      ).toThrow();
      engine.dispose();
    }
  });

  test("keeps archiveVoiceSchema backwards-compatible across live, TinyASR, Whisper, and OpenAI sources", () => {
    const parsed = archiveVoiceSchema.parse({
      mimeType: "audio/webm",
      durationMs: 5_000,
      language: "en-US",
      levels: [10, 20],
      lines: [{ id: "v1", startMs: 100, endMs: 1_200, text: "Hello" }]
    });
    expect(parsed.source).toBeUndefined();
    expect(parsed.model).toBeUndefined();

    const tinyasr = archiveVoiceSchema.parse({
      ...parsed,
      source: "browser-tinyasr",
      model: "tinyasr/en-vi",
      transcribedAt: "2026-12-30T06:00:00.000Z"
    });
    expect(tinyasr.source).toBe("browser-tinyasr");
    expect(tinyasr.model).toBe("tinyasr/en-vi");

    const enhanced = archiveVoiceSchema.parse({
      ...parsed,
      source: "server-ai",
      model: "openai/gpt-4o-mini-transcribe",
      transcribedAt: "2026-12-30T06:00:00.000Z"
    });
    expect(enhanced.source).toBe("server-ai");
  });

  test("normalizes archive language tags and formats multilingual labels cleanly for existing and new recordings", () => {
    expect(normalizeArchiveVoiceLanguage("auto", 0)).toBeNull();
    expect(normalizeArchiveVoiceLanguage("auto", 2)).toBe("mul");
    expect(normalizeArchiveVoiceLanguage("en-vi", 1)).toBe("mul");
    expect(normalizeArchiveVoiceLanguage("vi", 1)).toBe("vi-VN");
    expect(normalizeArchiveVoiceLanguage("en-US", 1)).toBe("en-US");
    expect(tinyAsrBcp47ForLang("auto")).toBe("mul");

    expect(describeVoice({ language: "mul", durationMs: 42_000 })).toBe("Multiple languages, 0:42");
    expect(describeVoice({ language: "en-vi", durationMs: 42_000 })).toBe("English + Vietnamese, 0:42");
    expect(describeVoice({ language: "auto", durationMs: 42_000 })).toBe("Auto-detected, 0:42");
    expect(describeVoice({ language: "vi-VN", durationMs: 42_000 })).toContain("Vietnamese");
    expect(describeVoice({ language: "en-US", durationMs: 42_000 })).toContain("English");
  });
});
