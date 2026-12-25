import { useEffect, useState } from "react";
import type * as React from "react";
import { findVoiceLineIndex, voiceCaptionAt, type VoiceLine } from "@jittle-lamp/shared";

// Longer than any line stays after its last word.
const CAPTION_LEAVES_WITHIN_MS = 60_000;

/** When the subtitle shown at `ms` changes, or null when it never does. */
export function nextCaptionChange(lines: readonly VoiceLine[], ms: number): number | null {
  const nextStart = lines[findVoiceLineIndex(lines, ms) + 1]?.startMs ?? null;
  const shown = voiceCaptionAt(lines, ms);
  if (!shown) return nextStart;
  // It leaves before the next line only after a pause; voiceCaptionAt alone knows when.
  let still = ms;
  let gone = nextStart ?? shown.endMs + CAPTION_LEAVES_WITHIN_MS;
  while (gone - still > 1) {
    const middle = Math.floor((still + gone) / 2);
    if (voiceCaptionAt(lines, middle)?.id === shown.id) still = middle;
    else gone = middle;
  }
  return Math.ceil(gone);
}

const VIDEO_EVENTS = ["play", "playing", "pause", "seeking", "seeked", "ratechange", "timeupdate"] as const;

/** The line being said. It changes at its moment, not at the next of the video's own time updates. */
export function useVoiceCaption(videoRef: React.RefObject<HTMLVideoElement | null>, lines: readonly VoiceLine[], isOn: boolean): VoiceLine | null {
  const [caption, setCaption] = useState<VoiceLine | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isOn || lines.length === 0) {
      setCaption(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = (): void => {
      clearTimeout(timer);
      const ms = video.currentTime * 1000;
      setCaption(voiceCaptionAt(lines, ms));
      if (video.paused || video.seeking) return;
      const change = nextCaptionChange(lines, ms);
      if (change !== null) timer = setTimeout(update, Math.max(4, (change - ms) / video.playbackRate));
    };
    for (const name of VIDEO_EVENTS) video.addEventListener(name, update);
    update();
    return () => {
      clearTimeout(timer);
      for (const name of VIDEO_EVENTS) video.removeEventListener(name, update);
    };
  }, [videoRef, lines, isOn]);
  return caption;
}
