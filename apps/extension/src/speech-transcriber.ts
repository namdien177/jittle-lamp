import { generateArchiveEntryId, splitPhraseIntoLines, type VoiceLine } from "@jittle-lamp/shared";

import {
  readLanguageAvailability,
  type LanguageAvailability,
  type SpeechRecognizer,
  type SpeechRecognizerConstructor,
  type SpeechResult,
  type SpeechResultEvent
} from "./speech-recognition";

export type TranscriptState = Readonly<{
  transcript: "on" | "off" | "unavailable";
  /** Why there is no transcript, in one short sentence. */
  message: string | null;
}>;

type Speech = Readonly<{ track: MediaStreamTrack; language: string | null }>;

type TranscriberOptions = Readonly<{
  recognizer: SpeechRecognizerConstructor | null;
  sessionId: string;
  /** The time on the video, which stands still while the recording is paused. */
  elapsedMs: () => number;
  onHeard: (lines: VoiceLine[], interim: string) => void;
  onState: (state: TranscriptState) => void;
}>;

/** One run of the recognizer. Chrome ends one now and then, and a pause ends it on purpose. */
type Run = {
  recognizer: SpeechRecognizer;
  startedAtMs: number;
  /** Set once nobody listens any more and only the last words are still awaited. */
  endedAtMs: number | null;
  /** What is being said and is not final yet. */
  interim: string;
  interimSinceMs: number | null;
  finalIndexes: Set<number>;
  lastFinal: { text: string; startSeconds: number; endSeconds: number; atMs: number } | null;
  hasHeard: boolean;
  isClosed: boolean;
  finishWaiting: () => void;
};

const lastWordsTimeoutMs = 1_500;
// Words show up about half a second after they were said, so the very last ones may not have yet.
const unseenWordsTimeoutMs = 600;
const firstRestartDelayMs = 250;
const maxFailuresInRow = 5;
// The recognizer answers this long after a word was said, as measured in Chrome.
const finalDelayMs = 300;
const interimDelayMs = 500;
// Chrome's own times are used only when they end close to now: they start over after a long silence.
const maxNativeTimeAgeMs = 4_000;
const nativeTimeToleranceMs = 500;
const repeatedFinalWindowMs = 1_000;
const spokenCharactersPerSecond = 15;
const maxLineLength = 500;

const notReadyMessage = "The chosen language still has to be downloaded in the voice setup.";
const stoppedMessage = "The transcript stopped working, but your voice is still recorded.";
const unavailableMessages: Record<Exclude<LanguageAvailability, "available">, string> = {
  unavailable: "This browser cannot transcribe the chosen language.",
  downloadable: notReadyMessage,
  downloading: "The chosen language is still being downloaded."
};
const errorsThatStay: Record<string, string> = {
  "language-not-supported": notReadyMessage,
  "service-not-allowed": notReadyMessage,
  "not-allowed": "The browser does not allow a transcript here."
};

/** Writes down what somebody says, on the video's clock. Whatever fails here, the recording goes on. */
export class SpeechTranscriber {
  private readonly allLines: VoiceLine[] = [];
  private speech: Speech | null = null;
  private run: Run | null = null;
  private lastRun: Run | null = null;
  private lastWords: Promise<void> = Promise.resolve();
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;

  constructor(private readonly options: TranscriberOptions) {}

  get lines(): readonly VoiceLine[] {
    return this.allLines;
  }

  listen(speech: Speech): void {
    if (this.speech?.track === speech.track && this.speech.language === speech.language) return;

    this.rest();
    this.speech = speech;
    this.failures = 0;
    void this.startWhenReady(speech);
  }

  /** Stops listening for a pause or a mute. Words that were being said still become a line. */
  rest(): void {
    clearTimeout(this.restartTimer);
    this.speech = null;
    const run = this.run;
    if (!run) return;

    this.run = null;
    this.lastRun = run;
    this.lastWords = this.waitForLastWords(run);
  }

  async finish(): Promise<void> {
    this.rest();
    await this.lastWords;
  }

  private async startWhenReady(speech: Speech): Promise<void> {
    const { recognizer } = this.options;
    if (speech.language === null) {
      this.options.onState({ transcript: "off", message: "No transcript, as chosen in the voice setup." });
      return;
    }
    if (!recognizer) {
      this.giveUp("This browser cannot turn speech into text.");
      return;
    }

    const availability = await readLanguageAvailability(recognizer, speech.language);
    // Paused, muted or stopped while Chrome was looking.
    if (this.speech !== speech) return;
    if (availability !== "available") {
      this.giveUp(unavailableMessages[availability]);
      return;
    }
    this.start(recognizer, speech.track, speech.language);
  }

  private start(Recognizer: SpeechRecognizerConstructor, track: MediaStreamTrack, language: string): void {
    // Words from before the pause come before the words after it.
    if (this.lastRun) this.close(this.lastRun);

    const recognizer = new Recognizer();
    recognizer.lang = language;
    recognizer.continuous = true;
    recognizer.interimResults = true;
    // Without this Chrome sends the sound to Google.
    recognizer.processLocally = true;
    if ("unspokenPunctuation" in recognizer) recognizer.unspokenPunctuation = true;

    const run: Run = {
      recognizer,
      startedAtMs: this.options.elapsedMs(),
      endedAtMs: null,
      interim: "",
      interimSinceMs: null,
      finalIndexes: new Set(),
      lastFinal: null,
      hasHeard: false,
      isClosed: false,
      finishWaiting: () => undefined
    };
    recognizer.onstart = () => {
      run.startedAtMs = this.nowOf(run);
    };
    recognizer.onresult = (event) => this.hear(run, event);
    recognizer.onerror = (event) => this.recover(run, event.error);
    recognizer.onend = () => this.recover(run, null);

    this.run = run;
    try {
      recognizer.start(track);
      this.options.onState({ transcript: "on", message: null });
    } catch {
      this.recover(run, "start");
    }
  }

  private hear(run: Run, event: SpeechResultEvent): void {
    if (run.isClosed) return;

    run.hasHeard = true;
    this.failures = 0;
    const lines: VoiceLine[] = [];
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      if (!result?.isFinal || run.finalIndexes.has(index)) continue;
      run.finalIndexes.add(index);
      if (this.isRepeated(run, result)) continue;
      lines.push(...this.addFinal(run, result));
    }

    run.interim = interimTextOf(event);
    if (run.interim) run.interimSinceMs ??= this.nowOf(run);
    if (!run.interim) run.interimSinceMs = null;
    this.options.onHeard(lines, run.interim);

    const hasLastWords = run.endedAtMs !== null && !run.interim;
    if (hasLastWords) run.finishWaiting();
  }

  /** The engine sometimes delivers one phrase twice; people also say "no" twice. */
  private isRepeated(run: Run, result: SpeechResult): boolean {
    const last = run.lastFinal;
    if (!last || last.text !== textOf(result)) return false;
    if (result.speechEndTime) return last.startSeconds === result.speechStartTime && last.endSeconds === result.speechEndTime;
    return run.interimSinceMs === null && this.nowOf(run) - last.atMs < repeatedFinalWindowMs;
  }

  private addFinal(run: Run, result: SpeechResult): VoiceLine[] {
    const text = textOf(result);
    const nowMs = this.nowOf(run);
    const lines = this.addLines(text, nativeTimeOf(run, result, nowMs) ?? guessedTimeOf(run, text, nowMs));
    run.lastFinal = { text, startSeconds: result.speechStartTime ?? 0, endSeconds: result.speechEndTime ?? 0, atMs: nowMs };
    run.interim = "";
    run.interimSinceMs = null;
    return lines;
  }

  private addLines(text: string, time: { startMs: number; endMs: number }): VoiceLine[] {
    const startMs = Math.max(0, time.startMs, this.allLines.at(-1)?.endMs ?? 0);
    const lines = splitPhraseIntoLines({ text, startMs, endMs: Math.max(startMs, time.endMs) }).map((line, index) => ({
      ...line,
      text: line.text.slice(0, maxLineLength),
      id: generateArchiveEntryId(this.options.sessionId, "voice", this.allLines.length + index)
    }));
    this.allLines.push(...lines);
    return lines;
  }

  /** After an error, or an end nobody asked for. */
  private recover(run: Run, error: string | null): void {
    if (run.isClosed) return;
    this.close(run);
    const speech = this.speech;
    if (this.run !== run || !speech?.language) return;

    this.run = null;
    const lastingProblem = error === null ? undefined : errorsThatStay[error];
    if (lastingProblem) {
      this.giveUp(lastingProblem);
      return;
    }
    // Silence is no failure, and neither is a run that ended after it did its work.
    if (error === "no-speech" || run.hasHeard) this.failures = 0;
    this.failures += 1;
    if (this.failures > maxFailuresInRow) {
      this.giveUp(stoppedMessage);
      return;
    }

    const { track, language } = speech;
    this.restartTimer = setTimeout(
      () => this.start(this.options.recognizer!, track, language),
      firstRestartDelayMs * 2 ** (this.failures - 1)
    );
  }

  private giveUp(message: string): void {
    this.options.onState({ transcript: "unavailable", message });
  }

  /** Gives the recognizer a moment for the last words, and longer when somebody was talking. */
  private async waitForLastWords(run: Run): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>((resolve) => {
      run.endedAtMs = this.options.elapsedMs();
      run.finishWaiting = resolve;
      timer = setTimeout(resolve, run.interim ? lastWordsTimeoutMs : unseenWordsTimeoutMs);
      try {
        run.recognizer.stop();
      } catch {
        resolve();
      }
    });
    clearTimeout(timer);
    this.close(run);
  }

  /** Ends a run. Words that never became final are kept the way they were last heard. */
  private close(run: Run): void {
    if (run.isClosed) return;
    run.isClosed = true;
    run.finishWaiting();
    if (this.lastRun === run) this.lastRun = null;

    const { recognizer } = run;
    recognizer.onstart = null;
    recognizer.onresult = null;
    recognizer.onerror = null;
    recognizer.onend = null;
    try {
      recognizer.abort();
    } catch {
      // It had already ended.
    }

    if (!run.interim) return;
    const lines = this.addLines(run.interim, guessedTimeOf(run, run.interim, this.nowOf(run)));
    this.options.onHeard(lines, "");
  }

  private nowOf(run: Run): number {
    return run.endedAtMs ?? this.options.elapsedMs();
  }
}

function textOf(result: SpeechResult): string {
  return result[0]?.transcript.trim() ?? "";
}

function interimTextOf(event: SpeechResultEvent): string {
  const parts: string[] = [];
  for (let index = event.resultIndex; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (result && !result.isFinal) parts.push(result[0]?.transcript ?? "");
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

function nativeTimeOf(run: Run, result: SpeechResult, nowMs: number): { startMs: number; endMs: number } | null {
  const { speechStartTime, speechEndTime } = result;
  if (speechStartTime === undefined || !speechEndTime || speechEndTime <= speechStartTime) return null;

  const endMs = run.startedAtMs + speechEndTime * 1_000;
  const isCloseToNow = endMs <= nowMs + nativeTimeToleranceMs && endMs >= nowMs - maxNativeTimeAgeMs;
  if (!isCloseToNow) return null;
  return { startMs: run.startedAtMs + speechStartTime * 1_000, endMs };
}

function guessedTimeOf(run: Run, text: string, nowMs: number): { startMs: number; endMs: number } {
  const endMs = Math.max(run.startedAtMs, nowMs - finalDelayMs);
  // A phrase that came without any earlier version of it was as long as it takes to say.
  const startMs = run.interimSinceMs === null
    ? endMs - (text.length / spokenCharactersPerSecond) * 1_000
    : run.interimSinceMs - interimDelayMs;
  return { startMs: Math.max(run.startedAtMs, Math.min(startMs, endMs)), endMs };
}
