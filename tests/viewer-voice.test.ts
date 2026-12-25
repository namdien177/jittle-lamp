import { describe, expect, test } from "bun:test";
import { splitPhraseIntoLines, voiceCaptionAt, type ArchiveVoice, type TimelineItem, type VoiceLine } from "@jittle-lamp/shared";
import { gapSkipTarget, spokenMoments } from "@jittle-lamp/viewer-core";

import { fileNameFrom, describeVoice } from "../apps/evidence-web/src/evidence-viewer-content";
import { buildViewerRows, type StreamFilter } from "../apps/evidence-web/src/evidence-rows";
import { marksNear } from "../packages/viewer-react/src/viewer-modal/timeline";
import { splitMatches, transcriptText } from "../packages/viewer-react/src/viewer-modal/transcript";
import { nextCaptionChange } from "../packages/viewer-react/src/viewer-modal/voice-caption";
import { learnStartDelay, planVoiceStep, type VoiceMoment } from "../packages/viewer-react/src/viewer-modal/voice-sync";
import { waveformBars, waveformPath } from "../packages/viewer-react/src/viewer-modal/waveform";

const lines: VoiceLine[] = [
  { id: "a", startMs: 1_000, endMs: 2_500, text: "Now I press save" },
  { id: "b", startMs: 2_600, endMs: 4_000, text: "and nothing happens" },
  { id: "c", startMs: 9_000, endMs: 10_000, text: "here it is again" }
];

function voiceWith(input: Partial<ArchiveVoice>): ArchiveVoice {
  return { mimeType: "audio/webm", startOffsetMs: 0, durationMs: 10_000, language: "en-US", levels: [], lines: [], ...input };
}

describe("keeping the voice in step with the video", () => {
  const playing: VoiceMoment = {
    targetSeconds: 5,
    videoMoves: true,
    videoRate: 1,
    voiceSeconds: 5,
    voicePlays: true,
    voiceRate: 1,
    voiceLengthSeconds: 60,
    secondsSinceSeek: 10,
    startDelaySeconds: 0.05
  };

  test("a difference nobody notices is left alone", () => {
    expect(planVoiceStep({ ...playing, voiceSeconds: 5.039 })).toEqual({ plays: true, rate: 1, seekTo: null });
    expect(planVoiceStep({ ...playing, voiceSeconds: 4.961 })).toEqual({ plays: true, rate: 1, seekTo: null });
  });

  test("a small difference is played away, at the video's own speed, until it is gone", () => {
    expect(planVoiceStep({ ...playing, voiceSeconds: 5.1 })).toEqual({ plays: true, rate: 0.95, seekTo: null });
    expect(planVoiceStep({ ...playing, voiceSeconds: 4.9 }).rate).toBeCloseTo(1.05);
    expect(planVoiceStep({ ...playing, videoRate: 2, voiceRate: 2, voiceSeconds: 4.9 }).rate).toBeCloseTo(2.1);
    // Under way, it does not stop at the edge of what is noticed.
    expect(planVoiceStep({ ...playing, voiceRate: 1.05, voiceSeconds: 4.97 }).rate).toBeCloseTo(1.05);
    expect(planVoiceStep({ ...playing, voiceRate: 1.05, voiceSeconds: 4.99 }).rate).toBe(1);
  });

  test("a large difference is a jump, at most once a second", () => {
    expect(planVoiceStep({ ...playing, voiceSeconds: 5.4 })).toEqual({ plays: true, rate: 1, seekTo: 5 });
    expect(planVoiceStep({ ...playing, voiceSeconds: 5.4, secondsSinceSeek: 0.6 })).toEqual({ plays: true, rate: 0.95, seekTo: null });
  });

  test("it starts where the video will be once it sounds, whatever happened while it was silent", () => {
    expect(planVoiceStep({ ...playing, voicePlays: false, voiceSeconds: 1, secondsSinceSeek: 0.1 })).toEqual({ plays: true, rate: 1, seekTo: 5.05 });
    expect(planVoiceStep({ ...playing, voicePlays: false, videoRate: 2 }).seekTo).toBeCloseTo(5.1);
  });

  test("near its end it starts where it is, because further on there is nothing left to hear", () => {
    const step = planVoiceStep({ ...playing, targetSeconds: 9.92, videoRate: 2, voicePlays: false, voiceLengthSeconds: 10, startDelaySeconds: 0.1 });
    expect(step.seekTo).toBeLessThan(9.96);
    expect(step.plays).toBe(true);
  });

  test("every start teaches it how long a start takes here", () => {
    expect(learnStartDelay(0.05, -0.06, 1)).toBeCloseTo(0.11);
    expect(learnStartDelay(0.11, 0.02, 2)).toBeCloseTo(0.1);
    expect(learnStartDelay(0.05, 2, 1)).toBe(0);
    expect(learnStartDelay(0.05, -2, 1)).toBe(0.3);
  });

  test("it is silent while the video stands still, and where nothing was recorded", () => {
    expect(planVoiceStep({ ...playing, videoMoves: false }).plays).toBe(false);
    // The microphone was turned on later than this.
    expect(planVoiceStep({ ...playing, targetSeconds: -0.5, voiceSeconds: 0 }).plays).toBe(false);
    // Past its end; playing there would start the voice from the beginning.
    expect(planVoiceStep({ ...playing, targetSeconds: 60, voiceSeconds: 60 }).plays).toBe(false);
    expect(planVoiceStep({ ...playing, targetSeconds: 0, voiceSeconds: 0 }).plays).toBe(true);
  });
});

describe("subtitles", () => {
  test("the next change is where the line starts, or where it leaves before a pause", () => {
    expect(nextCaptionChange(lines, 0)).toBe(1_000);
    // The second line follows at once, so the first stays until then.
    expect(nextCaptionChange(lines, 1_200)).toBe(2_600);
    const gone = nextCaptionChange(lines, 3_000)!;
    expect(gone).toBeGreaterThanOrEqual(4_000);
    expect(voiceCaptionAt(lines, gone - 1)?.id).toBe("b");
    expect(voiceCaptionAt(lines, gone)).toBeNull();
    expect(nextCaptionChange(lines, gone)).toBe(9_000);
  });

  test("nothing changes after the last one has left", () => {
    expect(nextCaptionChange(lines, nextCaptionChange(lines, 9_500)!)).toBeNull();
    expect(nextCaptionChange([], 0)).toBeNull();
  });

  test("walking from change to change shows every line once", () => {
    const talk: VoiceLine[] = splitPhraseIntoLines({ text: "one two three four ".repeat(40), startMs: 300, endMs: 40_000 }).map((line, index) => ({ ...line, id: String(index) }));
    const shown: string[] = [];
    for (let ms: number | null = 0; ms !== null; ms = nextCaptionChange(talk, ms)) {
      const caption = voiceCaptionAt(talk, ms);
      if (caption) shown.push(caption.id);
    }
    expect(shown).toEqual(talk.map((line) => line.id));
  });
});

describe("the waveform", () => {
  test("nothing is drawn where the microphone was off", () => {
    const bars = waveformBars(voiceWith({ startOffsetMs: 2_000, durationMs: 5_000, levels: Array(50).fill(60) }), 10_000, 10);
    expect(bars.map((bar) => bar !== null)).toEqual([false, false, true, true, true, true, true, false, false, false]);
  });

  test("a short recording is smooth and a long one keeps its peaks", () => {
    // A bar covers a twentieth of a second here, half of what one level does.
    const short = waveformBars(voiceWith({ durationMs: 500, levels: [0, 100, 0, 100, 0] }), 500, 10);
    expect(short[2]).toBeGreaterThan(short[1]!);
    expect(new Set(short).size).toBeGreaterThan(2);
    // One shout in ten seconds of silence, twenty levels to a bar.
    const levels = Array<number>(3_000).fill(0);
    levels[1_510] = 100;
    const long = waveformBars(voiceWith({ durationMs: 300_000, levels }), 300_000, 150);
    expect(long.filter((bar) => bar! > 0.4)).toHaveLength(1);
    expect(long[75]).toBeGreaterThan(0.4);
  });

  test("a quiet voice fills the strip, a silent room does not", () => {
    const quiet = waveformBars(voiceWith({ durationMs: 1_000, levels: [22, 20, 21, 20, 45, 45, 20, 22, 21, 20] }), 1_000, 5);
    expect(quiet[2]).toBe(1);
    expect(quiet[1]).toBeLessThan(0.1);
    const room = waveformBars(voiceWith({ durationMs: 1_000, levels: [22, 20, 24, 20, 21, 25, 20, 22, 21, 20] }), 1_000, 5);
    expect(Math.max(...room.map((bar) => bar ?? 0))).toBeLessThan(0.25);
  });

  test("without levels it shows when words are said", () => {
    // The third bar falls in the breath between the first two lines.
    expect(waveformBars(voiceWith({ lines }), 10_000, 10)).toEqual([0, 0.5, 0, 0.5, 0, 0, 0, 0, 0, 0.5]);
  });

  test("bars are mirrored around the middle, silence is a line without gaps", () => {
    expect(waveformPath([0, 1, null], 17)).toBe("M0 8h3v1h-3zM3 0h2v17h-2z");
  });
});

describe("skipping idle gaps", () => {
  test("a sentence is never cut, and the silence after it is", () => {
    const markers = spokenMoments(voiceWith({ lines: [{ id: "a", startMs: 5_000, endMs: 12_000, text: "a long story" }, { id: "b", startMs: 60_000, endMs: 61_000, text: "the end" }] }));
    for (let ms = 5_000; ms <= 12_000; ms += 100) expect(gapSkipTarget(markers, ms)).toBeNull();
    expect(gapSkipTarget(markers, 13_600)).toBe(58_500);
  });

  test("a voice without a transcript is not skipped either", () => {
    const levels = Array<number>(600).fill(24);
    levels.fill(70, 100, 180);
    levels.fill(70, 500, 520);
    const markers = spokenMoments(voiceWith({ startOffsetMs: 1_000, durationMs: 60_000, levels }));
    for (let ms = 11_000; ms <= 19_000; ms += 100) expect(gapSkipTarget(markers, ms)).toBeNull();
    expect(gapSkipTarget(markers, 21_000)).toBe(49_500);
    expect(spokenMoments(voiceWith({ levels: Array(50).fill(24) }))).toEqual([]);
  });

  test("a sentence that the transcript missed is not skipped, such as one in another language", () => {
    const levels = Array<number>(200).fill(24);
    levels.fill(70, 10, 20);
    levels.fill(70, 35, 80);
    const markers = spokenMoments(voiceWith({ levels, durationMs: 20_000, lines: [{ id: "a", startMs: 1_000, endMs: 2_000, text: "This part it understood." }] }));
    for (let ms = 3_500; ms <= 8_000; ms += 100) expect(gapSkipTarget(markers, ms)).toBeNull();
  });
});

describe("the words in the panel", () => {
  const item = (section: "voice" | "actions" | "network", id: string, offsetMs: number, label: string, payload: Record<string, unknown>): TimelineItem =>
    ({ id, seq: 1, at: "2026-12-25T00:00:00.000Z", offsetMs, section, kind: payload.kind, label, payload }) as unknown as TimelineItem;
  const timeline = [
    item("voice", "said-1", 1_000, "Now I press Save", { kind: "voice", text: "Now I press Save", durationMs: 1_500 }),
    item("actions", "click", 2_000, 'Click "Save" button', { kind: "interaction", type: "click" }),
    item("voice", "said-2", 4_000, "and nothing happens", { kind: "voice", text: "and nothing happens", durationMs: 2_000 })
  ];
  const rowsFor = (filter: Partial<StreamFilter>) =>
    buildViewerRows({ timeline, filter: { tab: "activity", query: "", subtype: "all", problemsOnly: false, stepId: null, ...filter }, mergeGroups: [], steps: [], selectedIds: new Set() }).map((row) => row.id);

  test("activity holds them among the actions, the transcript alone, and both searches find them", () => {
    expect(rowsFor({})).toEqual(["said-1", "click", "said-2"]);
    expect(rowsFor({ tab: "transcript" })).toEqual(["said-1", "said-2"]);
    expect(rowsFor({ query: "nothing" })).toEqual(["said-2"]);
    expect(rowsFor({ tab: "transcript", query: " save " })).toEqual(["said-1"]);
  });

  test("the problems filter hides them in the activity, and leaves the transcript whole", () => {
    expect(rowsFor({ problemsOnly: true })).toEqual([]);
    expect(rowsFor({ tab: "transcript", problemsOnly: true })).toEqual(["said-1", "said-2"]);
  });

  test("a search marks every match and changes no text", () => {
    const parts = splitMatches("Save, then save (again).", "SAVE");
    expect(parts.filter((part) => part.isMatch).map((part) => part.text)).toEqual(["Save", "save"]);
    expect(parts.map((part) => part.text).join("")).toBe("Save, then save (again).");
    expect(splitMatches("Save (again).", "(again)").filter((part) => part.isMatch)).toHaveLength(1);
    expect(splitMatches("Mật khẩu sai", "KHẨU").some((part) => part.isMatch)).toBe(true);
    expect(splitMatches("As it was", "  ")).toEqual([{ text: "As it was", isMatch: false }]);
  });

  test("the copied transcript has the times and the words", () => {
    expect(transcriptText(lines)).toBe("0:01 Now I press save\n0:02 and nothing happens\n0:09 here it is again");
  });

  test("the hover readout leaves the words to their own line", () => {
    const mark = { id: "a", lane: "voice" as const, offsetMs: 1_000, durationMs: 500, severity: "info" as const, label: "Now I press save" };
    expect(marksNear([mark], 1, 0.5)).toEqual([]);
  });

  test("the voice is described in words, and names a file", () => {
    expect(describeVoice({ language: "vi-VN", durationMs: 65_000 })).toBe("Vietnamese (Vietnam), 1:05");
    expect(describeVoice({ language: null, durationMs: 9_000 })).toBe("0:09");
    expect(fileNameFrom('Lưu lớp: "Tulip" / K2?')).toBe("Lưu lớp Tulip K2");
  });
});
