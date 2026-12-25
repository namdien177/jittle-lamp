// What the fake microphone plays, over and over: a second of silence, then two seconds that rise
// and fall in syllables like speech, so noise suppression keeps them. Loud and quiet are therefore
// known, and a test can tell from the sound alone whether the right part was recorded.

const SAMPLE_RATE = 48_000;
export const MICROPHONE_LOOP_SECONDS = 3;
const SILENT_SECONDS = 1;

function sampleAt(seconds: number): number {
  if (seconds < SILENT_SECONDS) return 0;
  const syllable = Math.max(0, Math.sin(2 * Math.PI * 4 * seconds)) ** 0.7;
  const pitch = 140 + 25 * Math.sin(2 * Math.PI * 0.8 * seconds);
  let voice = 0;
  for (const [harmonic, loudness] of [[1, 0.5], [2, 0.35], [3, 0.3], [5, 0.22], [8, 0.12], [13, 0.06]] as const) voice += loudness * Math.sin(2 * Math.PI * pitch * harmonic * seconds);
  return voice * syllable * 0.6;
}

export function microphoneWav(): Buffer {
  const samples = SAMPLE_RATE * MICROPHONE_LOOP_SECONDS;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sampleAt(index / SAMPLE_RATE))) * 32_767), 44 + index * 2);
  return wav;
}
