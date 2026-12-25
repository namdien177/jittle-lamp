import { voiceLevelsPerSecond, type ArchiveVoice } from "@jittle-lamp/shared";

// Closer together than defaultGapSkipOptions.settleMs, so playback never leaves in the middle of a sentence.
const MOMENT_EVERY_MS = 1000;
// The microphone hears the room too. A room louder than this is somebody talking without a pause.
const LOUDEST_ROOM = 40;
// Speech is well above the room it is spoken in.
const SPEECH_ABOVE_ROOM = 15;

/** How loud the recording is while nobody speaks. */
export function roomLevel(levels: readonly number[]): number {
  const quietestFirst = [...levels].sort((a, b) => a - b);
  return Math.min(LOUDEST_ROOM, quietestFirst[Math.floor(levels.length / 10)] ?? 0);
}

function momentsOfLines(voice: ArchiveVoice): number[] {
  return voice.lines.flatMap((line) => {
    const moments: number[] = [];
    for (let ms = line.startMs; ms < line.endMs; ms += MOMENT_EVERY_MS) moments.push(ms);
    return [...moments, line.endMs];
  });
}

function momentsOfLevels(voice: ArchiveVoice): number[] {
  const speech = roomLevel(voice.levels) + SPEECH_ABOVE_ROOM;
  const moments: number[] = [];
  for (const [index, level] of voice.levels.entries()) {
    if (level < speech) continue;
    const ms = voice.startOffsetMs + Math.round((index * 1000) / voiceLevelsPerSecond);
    if (ms - (moments.at(-1) ?? -MOMENT_EVERY_MS) >= MOMENT_EVERY_MS) moments.push(ms);
  }
  return moments;
}

/**
 * Moments of the video (ms) while someone talks: at most a second apart until they stop. The sound
 * counts next to the words, because a transcript leaves out what it did not understand.
 */
export function spokenMoments(voice: ArchiveVoice | undefined): number[] {
  if (!voice) return [];
  return [...momentsOfLines(voice), ...momentsOfLevels(voice)].sort((a, b) => a - b);
}
