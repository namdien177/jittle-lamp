import { describe, expect, test } from "bun:test";

import {
  buildTimeline,
  compactSessionArchive,
  isVoiceArtifact,
  parseSessionArchiveJson,
  pickSessionBundleFiles,
  sessionArchiveSchema,
  splitPhraseIntoLines,
  toExtensionWireArchive,
  toWebVtt,
  voiceArtifactMimeType,
  voiceCaptionAt,
  type ArchiveVoice,
  type SessionArchive,
  type VoiceLine
} from "@jittle-lamp/shared";
import { buildActivityRows, deriveProblems, deriveTimelineLaneMarks, keepProblemsWithCause } from "@jittle-lamp/viewer-core";

const startedAt = Date.parse("2026-12-25T03:00:00.000Z");
const at = (offsetMs: number): string => new Date(startedAt + offsetMs).toISOString();

const lines: VoiceLine[] = [
  { id: "s:voice:000000", startMs: 1_000, endMs: 2_500, text: "Now I press save" },
  { id: "s:voice:000001", startMs: 4_000, endMs: 6_000, text: "and nothing happens" }
];

const voice: ArchiveVoice = { mimeType: "audio/webm;codecs=opus", bytes: 4_000, startOffsetMs: 0, durationMs: 8_000, language: "en-US", levels: [0, 40, 80], lines };

function archiveWith(input: { voice?: ArchiveVoice; failedAt?: number } = {}): SessionArchive {
  return sessionArchiveSchema.parse({
    schemaVersion: 5,
    sessionId: "voice-session",
    name: "Saving a class",
    createdAt: at(0),
    updatedAt: at(8_000),
    phase: "ready",
    page: { url: "https://app.example.test/", title: "Classes" },
    artifacts: [
      { kind: "recording.webm", relativePath: "voice-session/recording.webm", mimeType: "video/webm" },
      { kind: "session.archive.json", relativePath: "voice-session/session.archive.json", mimeType: "application/json" }
    ],
    sections: {
      actions: [
        // Capture starts a moment after the session is created; the video's 0:00 is here.
        { id: "start", seq: 1, at: at(200), payload: { kind: "lifecycle", phase: "recording", detail: "Started" } },
        { id: "click", seq: 2, at: at(2_200), payload: { kind: "interaction", type: "click", selector: "#save", target: { tagName: "button", textPreview: "Save" } } }
      ],
      console: [],
      network: [
        { id: "ok", seq: 3, at: at(2_300), subtype: "fetch", payload: { kind: "network", method: "GET", url: "https://api.example.test/ok", status: 200, request: { headers: [] } } },
        { id: "failed", seq: 4, at: at(input.failedAt ?? 5_200), subtype: "fetch", payload: { kind: "network", method: "POST", url: "https://api.example.test/classes", status: 500, request: { headers: [] } } }
      ]
    },
    ...(input.voice ? { voice: input.voice } : {})
  });
}

describe("voice in the session archive", () => {
  test("archives without a voice stay as they are", () => {
    expect("voice" in archiveWith()).toBe(false);
  });

  test("the words and the waveform survive the extension's wire format and a second reading", () => {
    const wire = toExtensionWireArchive(archiveWith({ voice }));
    expect(wire.schemaVersion).toBe(3);
    expect(parseSessionArchiveJson(JSON.stringify(wire)).voice).toEqual(voice);
  });

  test("a voice that cannot be read is left out, and the recording still opens", () => {
    const wire = { ...toExtensionWireArchive(archiveWith({ voice })), voice: { ...voice, durationMs: -5 } };
    const archive = parseSessionArchiveJson(JSON.stringify(wire));
    expect(archive.voice).toBeUndefined();
    expect(archive.sections.actions).toHaveLength(2);
  });

  test("lines written in another order are read in the order they were said", () => {
    const wire = { ...toExtensionWireArchive(archiveWith({ voice })), voice: { ...voice, lines: [...lines].reverse() } };
    expect(parseSessionArchiveJson(JSON.stringify(wire)).voice?.lines).toEqual(lines);
  });

  test("compaction keeps the voice, and hides card numbers and dictated passwords in the words", () => {
    const spoken = (text: string): ArchiveVoice => ({ ...voice, lines: [{ id: "a", startMs: 0, endMs: 900, text }] });
    const compactedText = (text: string) => compactSessionArchive(archiveWith({ voice: spoken(text) })).voice?.lines[0]?.text;

    expect(compactSessionArchive(archiveWith({ voice })).voice).toEqual(voice);
    expect(compactedText("the password is hunter2 and then I log in")).toBe("the password is **** and then I log in");
    expect(compactedText("mật khẩu là abc123 nhé")).toBe("mật khẩu là **** nhé");
    expect(compactedText("I use card 4242 4242 4242 4242 here")).toBe("I use card **** here");
    expect(compactedText("my pin is 4 8 1 5 okay")).toBe("my pin is **** okay");
    // Ordinary speech about passwords, prices and years stays readable.
    expect(compactedText("it says the password is wrong")).toBe("it says the password is wrong");
    expect(compactedText("the password field is empty in 2026 and costs 1200")).toBe("the password field is empty in 2026 and costs 1200");
    expect(compactedText("the spin is 360 degrees and the margin is 12 pixels")).toBe("the spin is 360 degrees and the margin is 12 pixels");
    // Running it again changes nothing.
    const once = compactSessionArchive(archiveWith({ voice: spoken("the password is hunter2") }));
    expect(compactSessionArchive(once).voice).toEqual(once.voice);
  });
});

describe("secrets said in pieces", () => {
  const masked = (...texts: string[]) =>
    compactSessionArchive(archiveWith({ voice: { ...voice, lines: texts.map((text, index) => ({ id: `l${index}`, startMs: index * 1_000, endMs: index * 1_000 + 900, text })) } })).voice?.lines.map((line) => line.text);

  test("are hidden in every line they are spread over", () => {
    expect(masked("my card is 4242 4242", "4242", "4242 thanks")).toEqual(["my card is ****", "****", "**** thanks"]);
    expect(masked("the password is", "hunter2 I think")).toEqual(["the password is", "**** I think"]);
    expect(masked("it costs 1200", "in 2026", "and 1500 later")).toEqual(["it costs 1200", "in 2026", "and 1500 later"]);
  });
});

describe("a recording that was paused", () => {
  // Paused for ten seconds, two seconds in. The video goes on as if nothing had happened.
  const paused = (recorder?: SessionArchive["recorder"]): SessionArchive => {
    const base = archiveWith({ voice, failedAt: 15_200 });
    return {
      ...base,
      ...(recorder ? { recorder } : {}),
      sections: {
        ...base.sections,
        actions: [
          ...base.sections.actions,
          { id: "pause", seq: 5, at: at(2_200), tags: [], payload: { kind: "lifecycle", phase: "paused", detail: "Paused" } },
          { id: "resume", seq: 6, at: at(12_200), tags: [], payload: { kind: "lifecycle", phase: "recording", detail: "Resumed" } }
        ]
      }
    };
  };
  const offsetOf = (archive: SessionArchive, id: string) => buildTimeline(archive).find((item) => item.id === id)?.offsetMs;

  test("has its later events where they are on the video, next to the words about them", () => {
    expect(offsetOf(paused(), "click")).toBe(2_000);
    expect(offsetOf(paused(), "failed")).toBe(5_000);
    expect(offsetOf(paused(), "s:voice:000001")).toBe(4_000);
    // The line after the pause was said after it, also on the clock on the wall.
    expect(buildTimeline(paused()).find((item) => item.id === "s:voice:000001")?.at).toBe(at(14_200));
  });

  test("keeps its times when the test runner wrote it, because that video goes on while a person takes over", () => {
    expect(offsetOf(paused({ kind: "e2e-runner", runner: { name: "jl-e2e", version: "1.0.0" } }), "failed")).toBe(15_000);
  });
});

describe("voice among the events", () => {
  test("a spoken line sits at its moment on the video, between what happened around it", () => {
    const timeline = buildTimeline(archiveWith({ voice }));
    const shown = timeline.filter((item) => item.kind !== "lifecycle").map((item) => [item.id, item.offsetMs]);
    expect(shown).toEqual([["s:voice:000000", 1_000], ["click", 2_000], ["ok", 2_100], ["s:voice:000001", 4_000], ["failed", 5_000]]);
    expect(timeline.find((item) => item.id === "s:voice:000000")).toMatchObject({
      section: "voice",
      kind: "voice",
      label: "Now I press save",
      at: at(1_200),
      payload: { kind: "voice", text: "Now I press save", durationMs: 1_500 }
    });
  });

  test("talking does not take requests away from the action that caused them", () => {
    const items = buildTimeline(archiveWith({ voice }))
      .filter((item) => item.kind !== "lifecycle")
      .map((item) => ({ ...item, severity: item.id === "failed" ? ("error" as const) : ("info" as const) }));
    const rows = buildActivityRows(items, new Set<string>());
    expect(rows.map((row) => [row.type, row.id])).toEqual([["voice", "s:voice:000000"], ["action", "click"], ["voice", "s:voice:000001"], ["event", "failed"]]);
    const action = rows.find((row) => row.type === "action");
    expect(action?.type === "action" ? action.quiet?.itemIds : null).toEqual(["ok"]);
    expect(keepProblemsWithCause(items).map((item) => item.id)).toEqual(["click", "failed"]);
  });

  test("words are never a problem, and get a lane of their own with their length", () => {
    const timeline = buildTimeline(archiveWith({ voice }));
    expect(deriveProblems(timeline).map((problem) => problem.id)).toEqual(["failed"]);
    expect(deriveTimelineLaneMarks(timeline).filter((mark) => mark.lane === "voice")).toEqual([
      { id: "s:voice:000000", lane: "voice", offsetMs: 1_000, durationMs: 1_500, severity: "info", label: "Now I press save" },
      { id: "s:voice:000001", lane: "voice", offsetMs: 4_000, durationMs: 2_000, severity: "info", label: "and nothing happens" }
    ]);
  });
});

describe("subtitles", () => {
  const phrase = "I open the class list first, then I choose the Sunflower class, and when I change its capacity to twelve the page says that it was saved.";

  test("a long phrase becomes readable lines that share its time in order", () => {
    const split = splitPhraseIntoLines({ text: phrase, startMs: 1_000, endMs: 11_000 });
    expect(split.map((line) => line.text).join(" ")).toBe(phrase);
    expect(split.length).toBeGreaterThan(1);
    expect(split[0]?.startMs).toBe(1_000);
    expect(split.at(-1)?.endMs).toBe(11_000);
    for (const [index, line] of split.entries()) {
      expect(line.text.length).toBeLessThanOrEqual(84);
      expect(line.endMs - line.startMs).toBeLessThanOrEqual(7_000);
      if (index > 0) expect(line.startMs).toBe(split[index - 1]!.endMs);
    }
    // Lines end where a person would pause.
    expect(split[0]?.text.endsWith(",")).toBe(true);
  });

  test("a short phrase stays one line and is on screen long enough to read", () => {
    expect(splitPhraseIntoLines({ text: "  Save  it ", startMs: 500, endMs: 600 })).toEqual([{ text: "Save it", startMs: 500, endMs: 1_334 }]);
    expect(splitPhraseIntoLines({ text: "   ", startMs: 0, endMs: 900 })).toEqual([]);
  });

  test("languages written without spaces are split too", () => {
    const split = splitPhraseIntoLines({ text: "我先打开班级列表然后选择向日葵班级接着把人数改成十二人但是页面没有保存成功".repeat(2), startMs: 0, endMs: 12_000 });
    expect(split.length).toBeGreaterThan(1);
    for (const line of split) expect(line.text.length).toBeLessThanOrEqual(42);
  });

  test("the subtitle on screen is the line being said, and none in a silence", () => {
    const textAt = (ms: number) => voiceCaptionAt(lines, ms)?.text ?? null;
    expect(textAt(0)).toBeNull();
    expect(textAt(1_000)).toBe("Now I press save");
    // It lingers for a moment instead of flickering out with the last syllable.
    expect(textAt(2_700)).toBe("Now I press save");
    expect(textAt(3_500)).toBeNull();
    expect(textAt(4_000)).toBe("and nothing happens");
    expect(textAt(60_000)).toBeNull();
    expect(voiceCaptionAt([], 10)).toBeNull();
  });

  test("a subtitle file is valid WebVTT, whatever was said", () => {
    const vtt = toWebVtt([
      { id: "a", startMs: 0, endMs: 1_500, text: "if a < b && c --> d" },
      { id: "b", startMs: 3_661_001, endMs: 3_662_000, text: "one hour in" }
    ]);
    expect(vtt).toBe("WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nif a &lt; b &amp;&amp; c --&gt; d\n\n2\n01:01:01.001 --> 01:01:02.000\none hour in\n");
  });
});

describe("the voice file next to the video", () => {
  const bytes = new Uint8Array([1, 2, 3]);

  test("a bundle brings its voice along when it has one", () => {
    const files = { "s/session.archive.json": bytes, "s/recording.webm": bytes };
    expect(pickSessionBundleFiles(files).voice).toBeNull();
    expect(pickSessionBundleFiles({ ...files, "s/voice.webm": bytes }).voice).toEqual(bytes);
  });

  test("among an evidence's files, only the one stored as a voice is the voice", () => {
    expect(isVoiceArtifact({ kind: "attachment", mimeType: voiceArtifactMimeType })).toBe(true);
    // Somebody can attach a sound that has nothing to do with it, and a public link must not play that.
    expect(isVoiceArtifact({ kind: "attachment", mimeType: "audio/wav" })).toBe(false);
    expect(isVoiceArtifact({ kind: "attachment", mimeType: "audio/webm" })).toBe(false);
    expect(isVoiceArtifact({ kind: "attachment", mimeType: "image/png" })).toBe(false);
    expect(isVoiceArtifact({ kind: "recording", mimeType: "video/webm" })).toBe(false);
  });
});
