// AudioWorkletProcessor that resamples microphone audio from the device's native sample rate
// down to 16 kHz mono Float32 PCM (40 ms / 640-sample frames) for TinyASR.
// Built as a static extension file so it works cleanly under MV3 `script-src 'self'`.

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}

declare const sampleRate: number;
declare function registerProcessor(name: string, processorCtor: new () => AudioWorkletProcessor): void;

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 640; // 40 ms at 16 kHz

class PcmCaptureProcessor extends AudioWorkletProcessor {
  private readonly ratio = sampleRate / TARGET_SAMPLE_RATE;
  private position = 0;
  private prevInput = 0;
  private prevFiltered = 0;
  private buffer: number[] = [];

  override process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel || channel.length === 0) return true;

    const length = channel.length;
    const filtered = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      const a = i > 0 ? channel[i - 1]! : this.prevInput;
      const b = channel[i]!;
      const c = i + 1 < length ? channel[i + 1]! : b;
      filtered[i] = this.ratio >= 2 ? (a + b + c) / 3 : b;
    }

    let t = this.position;
    while (t < length - 1) {
      const k = Math.floor(t);
      const frac = t - k;
      const s0 = k < 0 ? this.prevFiltered : filtered[k]!;
      const s1 = filtered[k + 1]!;
      this.buffer.push(s0 + (s1 - s0) * frac);
      t += this.ratio;
    }

    this.position = t - length;
    this.prevInput = channel[length - 1]!;
    this.prevFiltered = filtered[length - 1]!;

    while (this.buffer.length >= CHUNK_SAMPLES) {
      const chunk = Float32Array.from(this.buffer.splice(0, CHUNK_SAMPLES));
      this.port.postMessage(chunk, [chunk.buffer]);
    }
    return true;
  }
}

registerProcessor("jl-pcm-capture", PcmCaptureProcessor);
