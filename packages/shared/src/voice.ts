import { z } from "zod/v4";

// What someone said while recording. The sound is a file of its own next to the video, so the video
// can be watched, shared and downloaded with or without it. The words travel in the session archive,
// on the video's clock. Recorders make both on the user's computer; no server transcribes anything.

export const voiceFileName = "voice.webm";
export const voiceMimeType = "audio/webm";
// The type a stored voice has, which is how it is told from any other sound somebody attaches.
// Copies, moves and migrations of an evidence keep the type, and rename the file.
export const voiceArtifactMimeType = `${voiceMimeType}; purpose=voice`;
export const maxVoiceUploadBytes = 10 * 1024 * 1024;
/** How often the loudness in `levels` was measured. */
export const voiceLevelsPerSecond = 10;

/** One subtitle: short enough to read while it is being said. */
export const voiceLineSchema = z.object({
  id: z.string().min(1),
  // Milliseconds on the video, so time spent paused does not count.
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  text: z.string().trim().min(1).max(500)
});

export const voiceTranscriptSourceSchema = z.enum(["live", "server-ai", "browser-tinyasr", "browser-whisper"]);
export type VoiceTranscriptSource = z.infer<typeof voiceTranscriptSourceSchema>;

export const archiveVoiceSchema = z.object({
  mimeType: z.string().startsWith("audio/"),
  bytes: z.number().int().nonnegative().optional(),
  // Where the voice file starts on the video; later than 0 when the microphone was turned on midway.
  startOffsetMs: z.number().int().nonnegative().default(0),
  durationMs: z.number().int().nonnegative(),
  // BCP 47, or null when nothing was transcribed.
  language: z.string().min(2).max(35).nullable().default(null),
  // Loudness from 0 to 100, from the start of the voice file; drawn as a waveform.
  levels: z.array(z.number().int().min(0).max(100)).max(20_000).default([]),
  // In the order they were said, whatever order they were written in.
  lines: z.array(voiceLineSchema).max(5_000).overwrite((lines) => lines.toSorted((a, b) => a.startMs - b.startMs)).default([]),
  // Provenance of `lines`; omitted on archives created before AI/local re-transcription.
  source: voiceTranscriptSourceSchema.optional(),
  model: z.string().min(1).max(120).optional(),
  transcribedAt: z.string().min(1).max(64).optional()
});

export type VoiceLine = z.infer<typeof voiceLineSchema>;
export type ArchiveVoice = z.infer<typeof archiveVoiceSchema>;
export type SpokenPhrase = Pick<VoiceLine, "text" | "startMs" | "endMs">;

/** The voice file among an evidence's stored files. */
export function isVoiceArtifact(artifact: { kind: string; mimeType: string }): boolean {
  return artifact.kind === "attachment" && artifact.mimeType === voiceArtifactMimeType;
}

// ---------------------------------------------------------------------------------------------
// From recognized phrases to subtitles
// ---------------------------------------------------------------------------------------------

// Two rows of 42 characters, for at most 7 seconds and at least 5/6 of one: the usual limits for
// subtitles people can follow.
const maxLineWidth = 84;
const maxLineMs = 7_000;
const minLineMs = 834;
// Chinese, Japanese and Korean characters take the room of two.
const wideCharacter = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠]/;
const pauseMark = /[.,;:!?…。，、；：！？]$/;

function widthOf(text: string): number {
  let width = 0;
  for (const character of text) width += wideCharacter.test(character) ? 2 : 1;
  return width;
}

/** Words with the space and punctuation that follow them, in any script. */
function splitWords(text: string): string[] {
  const words: string[] = [];
  for (const { segment, isWordLike } of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    const last = words.length - 1;
    if (isWordLike || last < 0) words.push(segment);
    else words[last] += segment;
  }
  return words;
}

/** Where to end a line that is full: after the last pause in its second half, or right here. */
function findLineEnd(words: readonly string[]): number {
  for (let index = words.length - 1; index >= Math.ceil(words.length / 2); index -= 1) {
    if (pauseMark.test(words[index - 1]!.trimEnd())) return index;
  }
  return words.length;
}

function groupWords(words: readonly string[], maxWidth: number): string[] {
  const groups: string[] = [];
  let line: string[] = [];
  for (const word of words) {
    if (line.length > 0 && widthOf(`${line.join("")}${word}`.trimEnd()) > maxWidth) {
      const end = findLineEnd(line);
      groups.push(line.slice(0, end).join(""));
      line = line.slice(end);
    }
    line.push(word);
  }
  groups.push(line.join(""));
  return groups.map((group) => group.trim()).filter(Boolean);
}

/**
 * Subtitle lines for one recognized phrase. Recognizers time a whole phrase, not its words, so each
 * line gets the share of the time that its length has in the text.
 */
export function splitPhraseIntoLines(phrase: SpokenPhrase): SpokenPhrase[] {
  const text = phrase.text.replace(/\s+/g, " ").trim();
  if (!text) return [];
  const startMs = Math.max(0, Math.round(phrase.startMs));
  const endMs = Math.max(startMs + minLineMs, Math.round(phrase.endMs));
  const width = widthOf(text);
  const lineCount = Math.max(Math.ceil(width / maxLineWidth), Math.ceil((endMs - startMs) / maxLineMs));
  const texts = groupWords(splitWords(text), Math.min(maxLineWidth, Math.ceil(width / lineCount) + 8));

  const totalWidth = texts.reduce((sum, line) => sum + widthOf(line), 0);
  let widthBefore = 0;
  let lineStartMs = startMs;
  return texts.map((line) => {
    widthBefore += widthOf(line);
    const lineEndMs = Math.round(startMs + ((endMs - startMs) * widthBefore) / totalWidth);
    const timed = { text: line, startMs: lineStartMs, endMs: Math.min(lineEndMs, lineStartMs + maxLineMs) };
    lineStartMs = timed.endMs;
    return timed;
  });
}

// ---------------------------------------------------------------------------------------------
// Showing them
// ---------------------------------------------------------------------------------------------

// A subtitle stays this long after its last word, so it does not flicker between two lines.
const captionLingerMs = 400;

/** Index of the last line that has started, or -1 before the first word. Lines are in time order. */
export function findVoiceLineIndex(lines: readonly VoiceLine[], ms: number): number {
  let start = 0;
  let end = lines.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (lines[middle]!.startMs <= ms) {
      start = middle + 1;
      continue;
    }
    end = middle;
  }
  return start - 1;
}

/** The subtitle to show at a moment of the video, or null in a silence. */
export function voiceCaptionAt(lines: readonly VoiceLine[], ms: number): VoiceLine | null {
  const line = lines[findVoiceLineIndex(lines, ms)];
  if (!line || ms >= line.endMs + captionLingerMs) return null;
  return line;
}

function formatCueTime(ms: number): string {
  const pad = (value: number, length: number): string => String(Math.floor(value)).padStart(length, "0");
  return `${pad(ms / 3_600_000, 2)}:${pad((ms / 60_000) % 60, 2)}:${pad((ms / 1_000) % 60, 2)}.${pad(ms % 1_000, 3)}`;
}

/** The lines as a WebVTT file, which video players and editors read. */
export function toWebVtt(lines: readonly VoiceLine[]): string {
  const cues = lines.map((line, index) => {
    const text = line.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `${index + 1}\n${formatCueTime(line.startMs)} --> ${formatCueTime(line.endMs)}\n${text}\n`;
  });
  return ["WEBVTT\n", ...cues].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Secrets said aloud
// ---------------------------------------------------------------------------------------------

const spokenMask = "****";
// 13 to 19 digits, as read from a payment card, with or without spaces.
const spokenCardNumber = /(?<!\d)\d(?:[\s-]?\d){12,18}(?!\d)/g;
// "The password is hunter2": only a value with a digit in it, because "the password is wrong" is
// what people say about a bug.
const spokenCredential = /(?<![\p{L}\p{N}])((?:password|passcode|passwort|pin|otp|token|secret|mật khẩu|mã pin)(?:\s+(?:is|equals|là)\s+|\s*[:=]\s*))((?=\S*\d)\S+(?:\s+\d+(?!\S))*)/giu;

// A secret can go on in the next line, so what is left of each line keeps its place.
function maskEachLine(secret: string): string {
  return secret.replace(/[^\n]+/g, spokenMask);
}

/** Hides secrets in the words. The sound itself is left as it was recorded. */
export function maskVoice(voice: ArchiveVoice): ArchiveVoice {
  const spoken = voice.lines.map((line) => line.text.replace(/\s+/g, " ")).join("\n");
  const texts = spoken
    .replace(spokenCardNumber, maskEachLine)
    .replace(spokenCredential, (_match, lead: string, secret: string) => `${lead}${maskEachLine(secret)}`)
    .split("\n");
  return { ...voice, lines: voice.lines.map((line, index) => ({ ...line, text: texts[index] ?? spokenMask })) };
}
