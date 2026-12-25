import { loudnessOf } from "./voice-level";

// 85 ms of sound at 48 kHz, so nothing is missed between two readings 50 ms apart.
const readSamples = 4_096;

/**
 * An audio graph without an output device: nothing is played, and changing the speakers cannot
 * disturb it.
 */
export function createSilentAudioContext(): AudioContext {
  return new AudioContext({ sinkId: { type: "none" } } as AudioContextOptions);
}

/** Reads how loud a sound is right now. Connect a source to `node`. */
export class LevelReader {
  readonly node: AnalyserNode;
  private readonly samples = new Float32Array(readSamples);

  constructor(context: AudioContext) {
    this.node = context.createAnalyser();
    this.node.fftSize = readSamples;
  }

  read(): number {
    this.node.getFloatTimeDomainData(this.samples);
    return loudnessOf(this.samples);
  }
}
