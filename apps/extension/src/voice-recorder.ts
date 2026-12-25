import { voiceMimeType } from "@jittle-lamp/shared";

import { createSilentAudioContext, LevelReader } from "./level-reader";
import { closeMicrophone } from "./microphone";
import { VoiceLevels } from "./voice-level";

export type VoiceFile = Readonly<{
  blob: Blob;
  /** Where the file begins on the video. */
  startOffsetMs: number;
  durationMs: number;
  levels: number[];
}>;

/** Unplugged, another microphone can go on in the same file. Broken, nothing can. */
export type VoiceLoss = "unplugged" | "broken";

const measureEveryMs = 50;
// A measurement covers the 85 ms before it, so it stands for a moment that is just over.
const measurementAgeMs = 45;
const audioStartTimeoutMs = 3_000;

/**
 * Records a microphone into a file of its own. The sound goes through an audio graph instead of
 * straight to the recorder: one file then covers the whole recording, silent where there was
 * nothing to hear, even when the microphone is unplugged or changed on the way.
 */
export class VoiceRecorder {
  private readonly recorder: MediaRecorder;
  private readonly levels = new VoiceLevels();
  private readonly blob: Promise<Blob>;
  private source: MediaStreamAudioSourceNode | null = null;
  private microphone: MediaStream | null = null;
  private elapsedMs: () => number = () => 0;
  private startOffsetMs = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private isMuted = false;
  private currentLevel = 0;
  private brokenAtMs: number | null = null;

  /** Gets everything ready, so that `start` takes no time. */
  static async open(microphone: MediaStream, onLost: (loss: VoiceLoss) => void): Promise<VoiceRecorder> {
    const context = createSilentAudioContext();
    try {
      await waitUntilRunning(context);
      const recorder = new VoiceRecorder(context, onLost);
      recorder.useMicrophone(microphone);
      return recorder;
    } catch (error) {
      void context.close().catch(() => undefined);
      throw error;
    }
  }

  private constructor(
    private readonly context: AudioContext,
    private readonly onLost: (loss: VoiceLoss) => void,
    private readonly levelReader = new LevelReader(context),
    private readonly output: MediaStreamAudioDestinationNode = context.createMediaStreamDestination()
  ) {
    output.channelCount = 1;
    this.recorder = new MediaRecorder(output.stream, { mimeType: `${voiceMimeType};codecs=opus`, audioBitsPerSecond: 32_000 });
    this.blob = new Promise((resolve) => {
      const chunks: Blob[] = [];
      this.recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
      // A recorder that breaks still hands over what it has, and then stops.
      this.recorder.addEventListener("error", () => this.breakDown());
      this.recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: voiceMimeType })));
    });
  }

  /** The live microphone, or null after it was unplugged. */
  get track(): MediaStreamTrack | null {
    const track = this.microphone?.getAudioTracks()[0];
    return track?.readyState === "live" ? track : null;
  }

  /** True once nothing more can go into the file. */
  get isBroken(): boolean {
    return this.brokenAtMs !== null;
  }

  /** How loud it is right now, from 0 to 100. */
  get level(): number {
    return this.currentLevel;
  }

  start(elapsedMs: () => number): void {
    this.elapsedMs = elapsedMs;
    this.startOffsetMs = elapsedMs();
    // Without a timeslice Chrome writes the length and an index, so the file can be searched.
    this.recorder.start();
    this.timer = setInterval(() => this.measure(), measureEveryMs);
  }

  pause(): void {
    if (this.recorder.state === "recording") this.recorder.pause();
    this.currentLevel = 0;
  }

  resume(): void {
    if (this.recorder.state === "paused") this.recorder.resume();
  }

  /** The recording goes on in silence, which keeps the file as long as the video. */
  mute(): void {
    this.isMuted = true;
    this.currentLevel = 0;
    if (this.track) this.track.enabled = false;
  }

  unmute(): void {
    this.isMuted = false;
    if (this.track) this.track.enabled = true;
  }

  useMicrophone(microphone: MediaStream): void {
    this.dropMicrophone();
    this.microphone = microphone;
    this.source = this.context.createMediaStreamSource(microphone);
    this.source.connect(this.levelReader.node);
    this.source.connect(this.output);

    const track = microphone.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !this.isMuted;
    track.addEventListener("ended", () => {
      if (this.microphone !== microphone) return;
      this.currentLevel = 0;
      this.onLost("unplugged");
    });
  }

  async stop(): Promise<VoiceFile> {
    const durationMs = (this.brokenAtMs ?? this.elapsedMs()) - this.startOffsetMs;
    clearInterval(this.timer);
    if (this.recorder.state !== "inactive") this.recorder.stop();
    const blob = await this.blob;
    this.close();
    return { blob, startOffsetMs: this.startOffsetMs, durationMs, levels: this.levels.finish(durationMs) };
  }

  /** Lets go of the microphone without keeping anything. */
  close(): void {
    clearInterval(this.timer);
    this.dropMicrophone();
    void this.context.close().catch(() => undefined);
  }

  private breakDown(): void {
    this.brokenAtMs = this.elapsedMs();
    this.currentLevel = 0;
    clearInterval(this.timer);
    this.dropMicrophone();
    this.onLost("broken");
  }

  private dropMicrophone(): void {
    this.source?.disconnect();
    this.source = null;
    const microphone = this.microphone;
    this.microphone = null;
    if (microphone) closeMicrophone(microphone);
  }

  private measure(): void {
    if (this.recorder.state !== "recording") return;

    this.currentLevel = this.readLevel();
    this.levels.add(this.elapsedMs() - this.startOffsetMs - measurementAgeMs, this.currentLevel);
  }

  private readLevel(): number {
    if (this.isMuted || !this.track) return 0;
    return this.levelReader.read();
  }
}

async function waitUntilRunning(context: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("The audio did not start.")), audioStartTimeoutMs);
  });
  try {
    await Promise.race([context.resume(), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}
