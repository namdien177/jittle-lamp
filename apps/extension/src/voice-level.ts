import { voiceLevelsPerSecond } from "@jittle-lamp/shared";

// Speech into a laptop lies between about -45 and -15 dB, so this range shows a whisper and still
// leaves room at the top.
const quietestDb = -60;
const loudestDb = -10;
const maxLevels = 20_000;

/** How loud some sound is, from 0 for silence to 100. */
export function loudnessOf(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  if (sum === 0) return 0;

  const db = 10 * Math.log10(sum / samples.length);
  const level = ((db - quietestDb) / (loudestDb - quietestDb)) * 100;
  return Math.round(Math.min(100, Math.max(0, level)));
}

/** The loudness of a whole voice file, one number for each tenth of a second. */
export class VoiceLevels {
  private readonly levels: number[] = [];

  /** Keeps the loudest measurement of each tenth. `ms` counts from the start of the file. */
  add(ms: number, level: number): void {
    const index = Math.floor((ms * voiceLevelsPerSecond) / 1_000);
    if (index < 0 || index >= maxLevels) return;
    // A measurement that came late also stands for the tenths before it.
    while (this.levels.length <= index) this.levels.push(level);
    this.levels[index] = Math.max(this.levels[index]!, level);
  }

  finish(durationMs: number): number[] {
    const count = Math.min(maxLevels, Math.ceil((durationMs * voiceLevelsPerSecond) / 1_000));
    return Array.from({ length: count }, (_, index) => this.levels[index] ?? 0);
  }
}

const silentForMs = 6_000;

/** Notices a microphone that is on and gives no sound at all, such as one muted by its own switch. */
export class SilenceWatch {
  private listeningSinceMs: number | null = null;
  private hasHeard = false;

  hear(level: number, elapsedMs: number): void {
    this.listeningSinceMs ??= elapsedMs;
    if (level > 0) this.hasHeard = true;
  }

  rest(): void {
    this.listeningSinceMs = null;
  }

  isSilent(elapsedMs: number): boolean {
    if (this.hasHeard || this.listeningSinceMs === null) return false;
    return elapsedMs - this.listeningSinceMs >= silentForMs;
  }
}
