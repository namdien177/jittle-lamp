import { voiceMimeType, type ArchiveVoice, type VoiceCapture } from "@jittle-lamp/shared";

import { closeMicrophone, describeMicrophoneError, openMicrophone } from "./microphone";
import { findOnDeviceRecognizer } from "./speech-recognition";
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
  private readonly transcriber: LiveTranscriber;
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
      this.transcriber = new TinyAsrLiveTranscriber({
        sessionId,
        elapsedMs: () => this.elapsedMs(),
        onHeard: (lines, interim) => this.monitor.hear(lines, interim),
        onReplace: (lines, interim) => this.monitor.replace(lines, interim),
        onState: (state) => this.showTranscript(state)
      });
    } else {
      const speech = new SpeechTranscriber({
        recognizer: findOnDeviceRecognizer(),
        sessionId,
        elapsedMs: () => this.elapsedMs(),
        onHeard: (lines, interim) => this.monitor.hear(lines, interim),
        onState: (state) => this.showTranscript(state)
      });
      this.transcriber = {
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

    this.capture = capture;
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
    const lastWords = this.transcriber.finish();
    try {
      const file = await this.recorder?.stop();
      if (!file) return { take: null, problem: this.problem };
      await lastWords;
      if (file.blob.size === 0) return { take: null, problem: "The voice could not be saved." };

      const lines = this.transcriber.lines.slice(0, maxLines);
      const model = this.transcriber.model;
      const voice: ArchiveVoice = {
        mimeType: voiceMimeType,
        bytes: file.blob.size,
        startOffsetMs: file.startOffsetMs,
        durationMs: file.durationMs,
        language: this.transcriber.resolvedLanguage ?? this.transcribedLanguage,
        levels: file.levels,
        lines,
        ...(lines.length > 0 ? { source: "live" as const, transcribedAt: new Date().toISOString() } : {}),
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
    this.transcriber.rest();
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

  private showTranscript(state: TranscriptState): void {
    this.transcript = state;
    if (state.transcript === "on") this.transcribedLanguage = this.capture?.language ?? null;
    this.showStatus();
  }

  private update(): void {
    const track = this.recorder?.track;
    const canListen = track && !this.isMuted && !this.isPaused && !this.problem;
    if (canListen) this.transcriber.listen({ track, language: this.capture?.language ?? null });
    if (!canListen) this.transcriber.rest();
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
