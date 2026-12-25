// Keeps the voice in step with the video. The video leads: nothing here ever touches it.

/** Closer than this, a voice and a picture look like one thing. */
const IN_STEP_SECONDS = 0.04;
// Once a correction runs it goes on until here, so it does not switch on and off around the limit.
const CORRECTED_SECONDS = 0.015;
/** Further apart than this, a small change of speed takes too long. */
const TOO_FAR_SECONDS = 0.25;
const MIN_SECONDS_BETWEEN_SEEKS = 1;
// Few enough percent that nobody hears it.
const CORRECTION = 0.05;
const LONGEST_START_DELAY_SECONDS = 0.3;
// Playing an audio file that is at its end starts it from the beginning.
const END_SECONDS = 0.05;

export type VoiceMoment = {
  /** Where the video is in the voice file; negative before the microphone was turned on. */
  targetSeconds: number;
  /** Playing, and not seeking or waiting for data. */
  videoMoves: boolean;
  videoRate: number;
  voiceSeconds: number;
  voicePlays: boolean;
  voiceRate: number;
  voiceLengthSeconds: number;
  secondsSinceSeek: number;
  /** How long this browser takes from "play" to sound, so the voice can start that much ahead. */
  startDelaySeconds: number;
};

/** The start delay after a start that left the voice `driftSeconds` ahead of the video. */
export function learnStartDelay(delaySeconds: number, driftSeconds: number, videoRate: number): number {
  return Math.min(LONGEST_START_DELAY_SECONDS, Math.max(0, delaySeconds - driftSeconds / videoRate));
}

export type VoiceStep = { plays: boolean; rate: number; seekTo: number | null };

/** What the voice has to do now to be where the video is. */
export function planVoiceStep(moment: VoiceMoment): VoiceStep {
  const { targetSeconds, videoRate } = moment;
  const wasRecorded = targetSeconds >= 0 && targetSeconds < moment.voiceLengthSeconds - END_SECONDS;
  if (!moment.videoMoves || !wasRecorded) return { plays: false, rate: videoRate, seekTo: null };

  const drift = moment.voiceSeconds - targetSeconds;
  const distance = Math.abs(drift);
  // Nobody hears a jump in silence, so it starts in the right place.
  if (!moment.voicePlays) {
    const seekTo = Math.min(targetSeconds + moment.startDelaySeconds * videoRate, moment.voiceLengthSeconds - END_SECONDS);
    return { plays: true, rate: videoRate, seekTo };
  }
  if (distance > TOO_FAR_SECONDS && moment.secondsSinceSeek >= MIN_SECONDS_BETWEEN_SEEKS) return { plays: true, rate: videoRate, seekTo: targetSeconds };

  const isCorrecting = moment.voiceRate !== videoRate;
  if (distance <= (isCorrecting ? CORRECTED_SECONDS : IN_STEP_SECONDS)) return { plays: true, rate: videoRate, seekTo: null };
  return { plays: true, rate: videoRate * (drift > 0 ? 1 - CORRECTION : 1 + CORRECTION), seekTo: null };
}
