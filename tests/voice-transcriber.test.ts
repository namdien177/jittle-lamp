import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import type { VoiceLine } from "@jittle-lamp/shared";

import type { LanguageAvailability, SpeechRecognizer, SpeechRecognizerConstructor, SpeechResult } from "../apps/extension/src/speech-recognition";
import { findOnDeviceRecognizer, pickSpokenLanguage } from "../apps/extension/src/speech-recognition";
import { SpeechTranscriber, type TranscriptState } from "../apps/extension/src/speech-transcriber";

let runs: FakeRecognizer[] = [];
let availability: LanguageAvailability = "available";
let endsWhenStopped = true;
let startError: Error | null = null;

class FakeRecognizer implements SpeechRecognizer {
  static available = async (): Promise<LanguageAvailability> => availability;
  static install = async (): Promise<boolean> => true;

  lang = "";
  continuous = false;
  interimResults = false;
  processLocally = false;
  unspokenPunctuation = false;
  onstart: SpeechRecognizer["onstart"] = null;
  onresult: SpeechRecognizer["onresult"] = null;
  onerror: SpeechRecognizer["onerror"] = null;
  onend: SpeechRecognizer["onend"] = null;
  isStopped = false;
  private readonly results: SpeechResult[] = [];

  start(): void {
    runs.push(this);
    if (startError) throw startError;
    this.onstart?.();
  }

  /** Chrome finishes what it has and ends; some tests have it take too long. */
  stop(): void {
    this.isStopped = true;
    if (endsWhenStopped) queueMicrotask(() => this.onend?.());
  }

  abort(): void {}

  /** Says something at a place in the results, as Chrome does: interim first, then final. */
  hear(index: number, transcript: string, final?: { start?: number; end?: number }): void {
    this.results[index] = {
      isFinal: final !== undefined,
      0: { transcript },
      ...(final?.start === undefined ? {} : { speechStartTime: final.start }),
      ...(final?.end === undefined ? {} : { speechEndTime: final.end })
    };
    this.onresult?.({ resultIndex: index, results: this.results });
  }
}

const track = { kind: "audio", readyState: "live" } as MediaStreamTrack;

function createTranscriber(recognizer: SpeechRecognizerConstructor | null = FakeRecognizer) {
  let nowMs = 0;
  const heard: string[] = [];
  const states: TranscriptState[] = [];
  const transcriber = new SpeechTranscriber({
    recognizer,
    sessionId: "jl_voice123",
    elapsedMs: () => nowMs,
    onHeard: (_lines, interim) => heard.push(interim),
    onState: (state) => states.push(state)
  });
  return {
    transcriber,
    heard,
    states,
    at(ms: number): FakeRecognizer {
      nowMs = ms;
      return runs.at(-1)!;
    },
    async listen(language: string | null = "en-US"): Promise<void> {
      transcriber.listen({ track, language });
      await settle();
    }
  };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
}

function timesOf(lines: readonly VoiceLine[]) {
  return lines.map(({ text, startMs, endMs }) => ({ text, startMs, endMs }));
}

beforeEach(() => {
  jest.useFakeTimers();
  runs = [];
  availability = "available";
  startError = null;
  endsWhenStopped = true;
});

afterEach(() => {
  jest.useRealTimers();
});

describe("writing down what is said", () => {
  test("keeps the sound on this computer and asks for punctuation", async () => {
    const { listen } = createTranscriber();
    await listen("vi-VN");

    expect(runs[0]).toMatchObject({ lang: "vi-VN", processLocally: true, continuous: true, interimResults: true, unspokenPunctuation: true });
  });

  test("uses Chrome's own times, counted from when listening started", async () => {
    const { transcriber, listen, at } = createTranscriber();
    at(5_000);
    await listen();

    at(7_900).hear(0, "the page stays");
    at(8_300).hear(0, "The page stays empty.", { start: 1.2, end: 3 });

    expect(timesOf(transcriber.lines)).toEqual([{ text: "The page stays empty.", startMs: 6_200, endMs: 8_000 }]);
    expect(transcriber.lines[0]?.id).toBe("jl_voice123:voice:000000");
  });

  test("uses its own clock once Chrome's times have started over", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();

    at(60_000).hear(0, "after a long");
    at(61_300).hear(0, "After a long silence.", { start: 0.4, end: 1.9 });

    expect(timesOf(transcriber.lines)).toEqual([{ text: "After a long silence.", startMs: 59_500, endMs: 61_000 }]);
  });

  test("uses its own clock when Chrome gives no times or only zeros", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();

    at(2_000).hear(0, "one");
    at(3_300).hear(0, "One two three.", {});
    at(6_000).hear(1, "four");
    at(7_300).hear(1, "Four five six.", { start: 0, end: 0 });

    expect(timesOf(transcriber.lines)).toEqual([
      { text: "One two three.", startMs: 1_500, endMs: 3_000 },
      { text: "Four five six.", startMs: 5_500, endMs: 7_000 }
    ]);
  });

  test("never starts a phrase before the last one ended", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();

    at(3_200).hear(0, "First thing.", { start: 1, end: 3 });
    at(4_800).hear(1, "Second thing.", { start: 2.5, end: 4.5 });

    expect(transcriber.lines[1]?.startMs).toBe(3_000);
  });

  test("drops a phrase that Chrome delivers twice, and keeps one that was said twice", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();

    at(2_000).hear(0, "No.", { start: 1, end: 1.9 });
    at(2_050).hear(0, "No.", { start: 1, end: 1.9 });
    at(2_100).hear(1, "No.", { start: 1, end: 1.9 });
    at(4_000).hear(2, "No.", { start: 3, end: 3.9 });

    expect(transcriber.lines).toHaveLength(2);
  });

  test("drops a phrase delivered twice without times", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();

    at(2_000).hear(0, "no");
    at(2_300).hear(0, "No.", {});
    at(2_310).hear(1, "No.", {});
    at(4_000).hear(2, "no");
    at(4_300).hear(2, "No.", {});

    expect(transcriber.lines).toHaveLength(2);
  });

  test("shows the words that are being said until they are final", async () => {
    const { listen, at, heard } = createTranscriber();
    await listen();

    at(1_000).hear(0, "it does");
    at(1_500).hear(0, "it does nothing");
    at(1_900).hear(0, "It does nothing.", { start: 0.5, end: 1.7 });

    expect(heard).toEqual(["it does", "it does nothing", ""]);
  });
});

describe("when recognition stops by itself", () => {
  test("listens again and goes on numbering the lines", async () => {
    const { transcriber, listen, at, states } = createTranscriber();
    await listen();
    at(2_000).hear(0, "First.", { start: 0.5, end: 1.8 });

    at(10_000).onend?.();
    jest.advanceTimersByTime(250);
    expect(runs).toHaveLength(2);
    at(12_500).hear(0, "Second.", { start: 1, end: 2.3 });

    expect(transcriber.lines.map((line) => line.id)).toEqual(["jl_voice123:voice:000000", "jl_voice123:voice:000001"]);
    expect(transcriber.lines[1]?.startMs).toBe(11_000);
    expect(states.every((state) => state.transcript === "on")).toBeTrue();
  });

  test("keeps words that never became final", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();
    at(2_000).hear(0, "and then it");

    at(2_600).onerror?.({ error: "network" });

    expect(transcriber.lines.map((line) => line.text)).toEqual(["and then it"]);
  });

  test("goes on through long silences", async () => {
    const { listen, states } = createTranscriber();
    await listen();

    for (let silence = 0; silence < 20; silence += 1) {
      runs.at(-1)!.onerror?.({ error: "no-speech" });
      jest.advanceTimersByTime(250);
    }

    expect(runs).toHaveLength(21);
    expect(states.at(-1)).toEqual({ transcript: "on", message: null });
  });

  test("gives up after repeated failures, and tries again after a mute", async () => {
    const { transcriber, listen, states } = createTranscriber();
    await listen();

    for (let failure = 0; failure < 8; failure += 1) {
      runs.at(-1)!.onerror?.({ error: "network" });
      jest.advanceTimersByTime(10_000);
    }
    expect(runs).toHaveLength(6);
    expect(states.at(-1)).toEqual({ transcript: "unavailable", message: "The transcript stopped working, but your voice is still recorded." });

    transcriber.rest();
    await listen();
    expect(runs).toHaveLength(7);
    expect(states.at(-1)?.transcript).toBe("on");
  });

  test("says why at once when the language is not on this computer", async () => {
    const { listen, states } = createTranscriber();
    await listen();

    runs[0]!.onerror?.({ error: "language-not-supported" });
    jest.advanceTimersByTime(60_000);

    expect(runs).toHaveLength(1);
    expect(states.at(-1)).toEqual({ transcript: "unavailable", message: "The chosen language still has to be downloaded in the voice setup." });
  });

  test("survives a browser that refuses to start", async () => {
    startError = new Error("not here");
    const { listen, states } = createTranscriber();
    await listen();
    jest.advanceTimersByTime(60_000);

    expect(states.at(-1)?.transcript).toBe("unavailable");
  });
});

describe("recording without a transcript", () => {
  test("is what no language means", async () => {
    const { listen, states } = createTranscriber();
    await listen(null);

    expect(runs).toHaveLength(0);
    expect(states).toEqual([{ transcript: "off", message: "No transcript, as chosen in the voice setup." }]);
  });

  test.each([
    ["unavailable", "This browser cannot transcribe the chosen language."],
    ["downloadable", "The chosen language still has to be downloaded in the voice setup."]
  ] as const)("says why a language that is %s gives none", async (state, message) => {
    availability = state;
    const { listen, states } = createTranscriber();
    await listen();

    expect(runs).toHaveLength(0);
    expect(states).toEqual([{ transcript: "unavailable", message }]);
  });

  test("never uses recognition that sends the sound away", async () => {
    class ServerRecognizer {
      static available = async (): Promise<LanguageAvailability> => "available";
      static install = async (): Promise<boolean> => true;
    }
    Object.defineProperty(globalThis, "SpeechRecognition", { configurable: true, value: ServerRecognizer });
    try {
      expect(findOnDeviceRecognizer()).toBeNull();
    } finally {
      Reflect.deleteProperty(globalThis, "SpeechRecognition");
    }

    const { listen, states } = createTranscriber(null);
    await listen();
    expect(states).toEqual([{ transcript: "unavailable", message: "This browser cannot turn speech into text." }]);
  });
});

describe("the last words", () => {
  test("are waited for while somebody is talking", async () => {
    endsWhenStopped = false;
    const { transcriber, listen, at } = createTranscriber();
    await listen();
    at(3_000).hear(0, "and it breaks");

    const finished = transcriber.finish();
    expect(runs[0]!.isStopped).toBeTrue();
    // The video's clock stands still for them, however long they take.
    at(4_000).hear(0, "And it breaks here.", { start: 2, end: 2.9 });
    await finished;

    expect(timesOf(transcriber.lines)).toEqual([{ text: "And it breaks here.", startMs: 2_000, endMs: 2_900 }]);
  });

  test("are kept as they were heard when Chrome does not finish them in time", async () => {
    endsWhenStopped = false;
    const { transcriber, listen, at, heard } = createTranscriber();
    await listen();
    at(3_000).hear(0, "and it breaks");

    const finished = transcriber.finish();
    jest.advanceTimersByTime(1_500);
    await finished;

    expect(transcriber.lines.map((line) => line.text)).toEqual(["and it breaks"]);
    expect(heard.at(-1)).toBe("");
  });

  test("are asked for even when Chrome has not shown any of them yet", async () => {
    endsWhenStopped = false;
    const { transcriber, listen, at } = createTranscriber();
    await listen();
    at(2_200);

    const finished = transcriber.finish();
    at(2_300).hear(0, "Done.", { start: 1.6, end: 2.1 });
    await finished;

    expect(timesOf(transcriber.lines)).toEqual([{ text: "Done.", startMs: 1_600, endMs: 2_434 }]);
  });

  test("do not hold up a recording for long when nobody was talking", async () => {
    endsWhenStopped = false;
    const { transcriber, listen } = createTranscriber();
    await listen();

    const finished = transcriber.finish();
    jest.advanceTimersByTime(600);
    await finished;

    expect(transcriber.lines).toHaveLength(0);
  });

  test("are not waited for in silence", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();
    at(2_000).hear(0, "Done.", { start: 1, end: 1.8 });

    await transcriber.finish();

    expect(transcriber.lines).toHaveLength(1);
  });

  test("come before the first words after a pause", async () => {
    const { transcriber, listen, at } = createTranscriber();
    await listen();
    at(3_000).hear(0, "before the pause");
    transcriber.rest();
    await listen();
    at(6_000).hear(0, "After the pause.", { start: 1, end: 2.8 });

    expect(transcriber.lines.map((line) => line.text)).toEqual(["before the pause", "After the pause."]);
    expect(transcriber.lines[1]!.startMs).toBeGreaterThanOrEqual(transcriber.lines[0]!.endMs);
  });
});

describe("the language to start with", () => {
  const offered = ["en-US", "vi-VN", "zh-CN", "zh-TW", "de-DE"];

  test.each([
    [["vi-VN"], "vi-VN"],
    [["vi"], "vi-VN"],
    [["de-AT", "en-US"], "de-DE"],
    [["zh-HK"], "zh-TW"],
    [["zh-SG"], "zh-CN"],
    [["fi-FI", "vi"], "vi-VN"],
    [["fi-FI"], "en-US"]
  ])("follows %p", (preferred, expected) => {
    expect(pickSpokenLanguage(preferred, offered)).toBe(expected);
  });

  test("is none when the browser offers none", () => {
    expect(pickSpokenLanguage(["en-US"], [])).toBeNull();
  });
});
