import {
  resolveTinyAsrOption,
  tinyAsrBcp47ForLang,
  voiceMimeType,
  type ArchiveVoice,
  type VoiceCapture,
  type VoiceLine
} from "@jittle-lamp/shared";

import { closeMicrophone, describeMicrophoneError, openMicrophone } from "./microphone";
import { findOnDeviceRecognizer, readLanguageAvailability } from "./speech-recognition";
import { SpeechTranscriber, type TranscriptState } from "./speech-transcriber";
import {
  canUseTinyAsrInExtension,
  TinyAsrLiveTranscriber,
  type LiveTranscriber
} from "./tinyasr-transcriber";
import { silentMicrophoneMessage } from "./voice-control";
import { SilenceWatch } from "./voice-level";
import type { VoiceMonitor } from "./voice-monitor";
import { VoiceRecorder, type VoiceLoss } from "./voice-recorder";

export type VoiceTake = Readonly<{ voice: ArchiveVoice; blob: Blob }>;
export type VoiceResult = Readonly<{ take: VoiceTake | null; problem: string | null }>;

const reportEveryMs = 100;
const maxLines = 5_000;
const lossMessages: Record<VoiceLoss, string> = {
  unplugged: "The microphone was disconnected. Turn voice on again to use another one.",
  broken: "The voice stopped recording. What you said before is kept."
};
const noTranscript: TranscriptState = { transcript: "off", message: null };

/** The voice of one recording: its file, its transcript and what others see of them. */
export class VoiceSession {
  private readonly primaryTranscriber: LiveTranscriber;
  private fallbackTranscriber: SpeechTranscriber | null = null;
  private usingFallback = false;
  private recorder: VoiceRecorder | null = null;
  private capture: VoiceCapture | null = null;
  private elapsedMs: () => number = () => 0;
  private reportTimer: ReturnType<typeof setInterval> | undefined;
  private transcript = noTranscript;
  private transcribedLanguage: string | null = null;
  private problem: string | null = null;
  private isMuted = false;
  private isPaused = false;
  private isOver = false;
  private readonly silenceWatch = new SilenceWatch();
  private isSilent = false;

  constructor(
    private readonly sessionId: string,
    private readonly monitor: VoiceMonitor
  ) {
    if (canUseTinyAsrInExtension()) {
      this.primaryTranscriber = new TinyAsrLiveTranscriber({
        sessionId,
        elapsedMs: () => this.elapsedMs(),
        onHeard: (lines, interim) => this.monitor.hear(lines, interim),
        onReplace: (lines, interim) => this.monitor.replace(lines, interim),
        onState: (state) => this.handlePrimaryState(state)
      });
    } else {
      const speech = this.createSpeechTranscriber();
      this.primaryTranscriber = {
        get lines() {
          return speech.lines;
        },
        get model() {
          return null;
        },
        get resolvedLanguage() {
          return null;
        },
        listen: (input) => speech.listen(input),
        rest: () => speech.rest(),
        finish: () => speech.finish()
      };
    }
  }

  private createSpeechTranscriber(): SpeechTranscriber {
    return new SpeechTranscriber({
      recognizer: findOnDeviceRecognizer(),
      sessionId: this.sessionId,
      elapsedMs: () => this.elapsedMs(),
      onHeard: (lines, interim) => this.monitor.hear(lines, interim),
      onState: (state) => this.showTranscript(state)
    });
  }

  /** Opens the microphone before the recording starts. Returns why it could not, or null. */
  async prepare(capture: VoiceCapture): Promise<string | null> {
    this.capture = capture;
    try {
      this.recorder = await this.openRecorder(capture);
      this.problem = null;
    } catch (error) {
      this.problem = describeMicrophoneError(error);
    }
    return this.problem;
  }

  /** Starts in the same moment as the video. */
  begin(elapsedMs: () => number): void {
    this.elapsedMs = elapsedMs;
    this.monitor.begin(this.sessionId);
    this.reportTimer = setInterval(() => this.reportLevel(), reportEveryMs);
    try {
      this.recorder?.start(elapsedMs);
    } catch (error) {
      this.recorder?.close();
      this.recorder = null;
      this.problem = describeMicrophoneError(error);
    }
    this.update();
  }

  pause(): void {
    this.isPaused = true;
    this.recorder?.pause();
    this.update();
  }

  resume(): void {
    this.isPaused = false;
    this.recorder?.resume();
    this.update();
  }

  mute(): void {
    this.isMuted = true;
    this.problem = null;
    this.recorder?.mute();
    this.update();
  }

  /** Starts the microphone, brings it back, or changes it. Returns why it could not, or null. */
  async turnOn(capture: VoiceCapture): Promise<string | null> {
    if (this.recorder?.isBroken) return lossMessages.broken;
    const isSameMicrophone = this.capture?.microphoneId === capture.microphoneId;
    const canGoOn = isSameMicrophone && Boolean(this.recorder?.track);
    try {
      if (!canGoOn) await this.changeMicrophone(capture);
    } catch (error) {
      const problem = describeMicrophoneError(error);
      // The microphone from before still works, so the voice goes on with that one.
      if (!this.recorder?.track) this.problem = problem;
      this.update();
      return problem;
    }

    const languageChanged = this.capture?.language !== capture.language;
    this.capture = capture;
    if (languageChanged) this.usingFallback = false;
    this.problem = null;
    this.isMuted = false;
    this.recorder?.unmute();
    this.update();
    return null;
  }

  /** Ends the voice in the same moment as the video. */
  async stop(): Promise<VoiceResult> {
    this.isOver = true;
    clearInterval(this.reportTimer);
    const lastWords = Promise.all([
      this.primaryTranscriber.finish(),
      this.fallbackTranscriber ? this.fallbackTranscriber.finish() : Promise.resolve()
    ]);
    try {
      const file = await this.recorder?.stop();
      if (!file) return { take: null, problem: this.problem };
      await lastWords;
      if (file.blob.size === 0) return { take: null, problem: "The voice could not be saved." };

      const combinedLines: VoiceLine[] = [
        ...this.primaryTranscriber.lines,
        ...(this.fallbackTranscriber?.lines ?? [])
      ]
        .toSorted((a, b) => a.startMs - b.startMs)
        .slice(0, maxLines);
      const model = this.usingFallback ? null : this.primaryTranscriber.model;
      const rawLanguage = this.usingFallback
        ? this.transcribedLanguage
        : (this.primaryTranscriber.resolvedLanguage ?? this.transcribedLanguage);
      const language = normalizeArchiveVoiceLanguage(rawLanguage, combinedLines.length);
      const voice: ArchiveVoice = {
        mimeType: voiceMimeType,
        bytes: file.blob.size,
        startOffsetMs: file.startOffsetMs,
        durationMs: file.durationMs,
        language,
        levels: file.levels,
        lines: combinedLines,
        ...(combinedLines.length > 0 ? { source: "live" as const, transcribedAt: new Date().toISOString() } : {}),
        ...(model ? { model } : {})
      };
      return { take: { voice, blob: file.blob }, problem: null };
    } catch {
      return { take: null, problem: "The voice could not be saved." };
    } finally {
      this.recorder?.close();
      this.monitor.end();
    }
  }

  /** Ends without keeping anything. */
  discard(): void {
    this.isOver = true;
    clearInterval(this.reportTimer);
    this.primaryTranscriber.rest();
    this.fallbackTranscriber?.rest();
    this.recorder?.close();
    this.recorder = null;
    this.monitor.end();
  }

  private async openRecorder(capture: VoiceCapture): Promise<VoiceRecorder> {
    const microphone = await openMicrophone(capture.microphoneId);
    try {
      return await VoiceRecorder.open(microphone, (loss) => this.loseMicrophone(loss));
    } catch (error) {
      closeMicrophone(microphone);
      throw error;
    }
  }

  private async changeMicrophone(capture: VoiceCapture): Promise<void> {
    if (this.recorder) {
      const microphone = await openMicrophone(capture.microphoneId);
      if (this.isOver) {
        closeMicrophone(microphone);
        return;
      }
      this.recorder.useMicrophone(microphone);
      return;
    }

    const recorder = await this.openRecorder(capture);
    if (this.isOver) {
      recorder.close();
      return;
    }
    try {
      recorder.start(this.elapsedMs);
    } catch (error) {
      recorder.close();
      throw error;
    }
    // Only now: a recorder that never started would never end either.
    this.recorder = recorder;
    if (this.isPaused) recorder.pause();
  }

  private reportLevel(): void {
    const level = this.recorder?.level ?? 0;
    const elapsedMs = this.elapsedMs();
    this.monitor.showLevel(level, elapsedMs);

    if (this.microphoneState() === "on") this.silenceWatch.hear(level, elapsedMs);
    if (this.microphoneState() !== "on") this.silenceWatch.rest();
    const isSilent = this.silenceWatch.isSilent(elapsedMs);
    if (isSilent === this.isSilent) return;
    this.isSilent = isSilent;
    this.showStatus();
  }

  private loseMicrophone(loss: VoiceLoss): void {
    if (this.isOver) return;
    this.problem = lossMessages[loss];
    this.update();
  }

  private handlePrimaryState(state: TranscriptState): void {
    if (state.transcript === "unavailable" && !this.usingFallback) {
      void this.tryChromeFallback(state);
      return;
    }
    this.showTranscript(state);
  }

  /**
   * Keeps existing v1.9.0 users working even offline or behind proxies blocking Hugging Face:
   * if TinyASR cannot download/start and Chrome already has that local language pack installed,
   * seamlessly hand off to Chrome's on-device SpeechTranscriber.
   */
  private async tryChromeFallback(failureState: TranscriptState): Promise<void> {
    const track = this.recorder?.track;
    const language = this.capture?.language ?? null;
    const recognizer = findOnDeviceRecognizer();
    const isConcreteBcp47 = Boolean(language && language !== "auto" && language !== "en-vi");
    if (!this.isOver && track && recognizer && isConcreteBcp47 && language) {
      const availability = await readLanguageAvailability(recognizer, language);
      if (!this.isOver && availability === "available" && this.recorder?.track === track) {
        this.usingFallback = true;
        this.primaryTranscriber.rest();
        this.fallbackTranscriber ??= this.createSpeechTranscriber();
        this.fallbackTranscriber.listen({ track, language });
        return;
      }
    }
    this.showTranscript(failureState);
  }

  private showTranscript(state: TranscriptState): void {
    this.transcript = state;
    if (state.transcript === "on") this.transcribedLanguage = this.capture?.language ?? null;
    this.showStatus();
  }

  private update(): void {
    const track = this.recorder?.track;
    const canListen = track && !this.isMuted && !this.isPaused && !this.problem;
    const language = this.capture?.language ?? null;

    if (!canListen) {
      this.primaryTranscriber.rest();
      this.fallbackTranscriber?.rest();
      this.showStatus();
      return;
    }

    // If an existing user saved a language TinyASR does not ship, route directly to Chrome's
    // local recognizer when available instead of failing.
    const needsFallbackForLanguage = Boolean(
      canUseTinyAsrInExtension() && language !== null && resolveTinyAsrOption(language) === null
    );
    if (this.usingFallback || needsFallbackForLanguage) {
      this.usingFallback = true;
      this.primaryTranscriber.rest();
      this.fallbackTranscriber ??= this.createSpeechTranscriber();
      this.fallbackTranscriber.listen({ track, language });
      this.showStatus();
      return;
    }

    this.fallbackTranscriber?.rest();
    this.primaryTranscriber.listen({ track, language });
    this.showStatus();
  }

  private showStatus(): void {
    if (this.isOver) return;
    this.monitor.showStatus({
      type: "status",
      microphone: this.microphoneState(),
      transcript: this.transcript.transcript,
      language: this.capture?.language ?? null,
      message: this.message()
    });
  }

  private message(): string | null {
    if (this.problem) return this.problem;
    if (this.isSilent) return silentMicrophoneMessage;
    if (!this.recorder) return null;
    return this.transcript.message;
  }

  private microphoneState(): "on" | "muted" | "paused" | "failed" | "off" {
    if (this.problem) return "failed";
    if (!this.recorder) return "off";
    // A mute outlasts a pause, so it is told first.
    if (this.isMuted) return "muted";
    if (this.isPaused) return "paused";
    return "on";
  }
}

/** Ensures archive.voice.language holds a valid BCP-47 tag (never raw "auto" or "en-vi"). */
export function normalizeArchiveVoiceLanguage(raw: string | null, lineCount: number): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "auto" || trimmed === "en-vi") {
    return lineCount > 0 ? "mul" : null;
  }
  return tinyAsrBcp47ForLang(raw);
}
