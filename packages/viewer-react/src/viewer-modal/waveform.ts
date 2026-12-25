import { voiceLevelsPerSecond, type ArchiveVoice } from "@jittle-lamp/shared";
import { roomLevel } from "@jittle-lamp/viewer-core";

export type WaveformSource = Pick<ArchiveVoice, "levels" | "lines" | "startOffsetMs" | "durationMs">;

// A quiet microphone still fills the strip, but a silent room is not blown up into a storm.
const MIN_RANGE = 25;
// How tall speech is drawn when only its words are known.
const SPOKEN_HEIGHT = 0.5;

/** Levels between two positions: the values between samples when zoomed in, their peaks when zoomed out. */
function levelBetween(levels: readonly number[], from: number, to: number): number {
  if (to - from < 1) {
    // Each level is the loudness halfway through its tenth of a second.
    const position = Math.min(levels.length - 1, Math.max(0, (from + to) / 2 - 0.5));
    const before = levels[Math.floor(position)] ?? 0;
    const after = levels[Math.ceil(position)] ?? before;
    return before + (after - before) * (position % 1);
  }
  const covered = levels.slice(Math.max(0, Math.floor(from)), Math.max(1, Math.ceil(to)));
  if (covered.length === 0) return 0;
  const mean = covered.reduce((sum, level) => sum + level, 0) / covered.length;
  // Peaks alone turn a long recording into one solid block.
  return (Math.max(...covered) + mean) / 2;
}

/** Loudness from 0 to 1 for each bar across the video, null where no voice was recorded. */
export function waveformBars(voice: WaveformSource, videoMs: number, count: number): Array<number | null> {
  const barMs = videoMs / count;
  const endMs = voice.startOffsetMs + voice.durationMs;
  // Silence is the room without a voice in it, not the microphone's zero.
  const room = roomLevel(voice.levels);
  const range = voice.levels.reduce((widest, level) => Math.max(widest, level - room), MIN_RANGE);
  return Array.from({ length: count }, (_, index) => {
    const fromMs = index * barMs;
    const middleMs = fromMs + barMs / 2;
    if (middleMs < voice.startOffsetMs || middleMs > endMs) return null;
    if (voice.levels.length === 0) return voice.lines.some((line) => line.startMs <= middleMs && middleMs < line.endMs) ? SPOKEN_HEIGHT : 0;
    const from = ((fromMs - voice.startOffsetMs) * voiceLevelsPerSecond) / 1000;
    const level = levelBetween(voice.levels, from, from + (barMs * voiceLevelsPerSecond) / 1000);
    return Math.max(0, level - room) / range;
  });
}

export const waveformBarWidth = 3;

/** The bars as one SVG path, mirrored around the middle of an odd `height`. Silence is a thin line. */
export function waveformPath(bars: ReadonlyArray<number | null>, height: number): string {
  const middle = (height - 1) / 2;
  return bars
    .map((bar, index) => {
      if (bar === null) return "";
      const reach = Math.round(bar * middle);
      const width = reach === 0 ? waveformBarWidth : waveformBarWidth - 1;
      return `M${index * waveformBarWidth} ${middle - reach}h${width}v${reach * 2 + 1}h${-width}z`;
    })
    .join("");
}
