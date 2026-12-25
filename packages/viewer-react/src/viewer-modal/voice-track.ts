import { useCallback, useEffect, useRef, useState } from "react";
import type * as React from "react";
import type { ArchiveVoice } from "@jittle-lamp/shared";

import { learnStartDelay, planVoiceStep } from "./voice-sync";

export type LoadVoice = () => Promise<Uint8Array>;

/** The voice file as an address the browser can play. It is read once someone wants to hear it. */
export function useVoiceFile(load: LoadVoice | null, mimeType: string, isWanted: boolean): { url: string | null; failed: boolean; retry: () => void; onError: () => void } {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!load || !isWanted || url !== null || failed) return;
    let left = false;
    load().then(
      (bytes) => {
        if (!left) setUrl(URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType })));
      },
      () => {
        if (!left) setFailed(true);
      }
    );
    return () => {
      left = true;
    };
  }, [load, mimeType, isWanted, url, failed]);
  useEffect(() => {
    if (url === null) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);
  const retry = useCallback((): void => {
    setUrl(null);
    setFailed(false);
  }, []);
  const onError = useCallback((): void => setFailed(true), []);
  return { url, failed, retry, onError };
}

function canMove(video: HTMLVideoElement): boolean {
  return !video.paused && !video.ended && !video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
}

// A recorder that writes as it goes leaves the length out of the file.
function lengthOf(audio: HTMLAudioElement, voice: Pick<ArchiveVoice, "durationMs"> | null): number {
  if (Number.isFinite(audio.duration)) return audio.duration;
  return voice ? voice.durationMs / 1000 : Infinity;
}

// A usual start delay; the first start tells the real one.
const USUAL_START_DELAY_SECONDS = 0.05;
// An audio element that just started does not know its own time yet.
const SETTLES_WITHIN_MS = 150;

const VIDEO_EVENTS = ["play", "playing", "pause", "seeking", "seeked", "waiting", "stalled", "ended", "ratechange", "timeupdate"] as const;

/** Plays the voice where the video is, as loud as the video is. */
export function useVoiceTrack(input: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  url: string | null;
  voice: Pick<ArchiveVoice, "startOffsetMs" | "durationMs"> | null;
  isOn: boolean;
}): void {
  const { videoRef, audioRef, url, voice, isOn } = input;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  useEffect(() => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video || !audio || url === null || !isOn) return;
    let soughtAt = -Infinity;
    let startDelay = USUAL_START_DELAY_SECONDS;
    let startedAt: number | null = null;
    // Set when the browser wants a click or a key before it plays sound.
    let isBlocked = false;
    audio.preservesPitch = true;

    const follow = (): void => {
      const now = performance.now();
      const targetSeconds = video.currentTime - (voiceRef.current?.startOffsetMs ?? 0) / 1000;
      const step = planVoiceStep({
        targetSeconds,
        videoMoves: canMove(video),
        videoRate: video.playbackRate,
        voiceSeconds: audio.currentTime,
        voicePlays: !audio.paused,
        voiceRate: audio.playbackRate,
        voiceLengthSeconds: lengthOf(audio, voiceRef.current),
        secondsSinceSeek: (now - soughtAt) / 1000,
        startDelaySeconds: startDelay
      });
      if (!step.plays) {
        startedAt = null;
        audio.pause();
        return;
      }
      // Its clock says nothing yet while it looks for the place it was sent to.
      if (isBlocked || audio.seeking) return;
      if (startedAt !== null) {
        if (now - startedAt < SETTLES_WITHIN_MS) return;
        startDelay = learnStartDelay(startDelay, audio.currentTime - targetSeconds, video.playbackRate);
        startedAt = null;
      }
      if (audio.playbackRate !== step.rate) audio.playbackRate = step.rate;
      if (step.seekTo !== null) {
        audio.currentTime = step.seekTo;
        soughtAt = now;
      }
      if (!audio.paused) return;
      startedAt = now;
      audio.play().catch((error: unknown) => {
        // A pause or a seek came before it could start.
        if (error instanceof Error && error.name === "AbortError") return;
        isBlocked = true;
      });
    };
    const copyVolume = (): void => {
      audio.volume = video.volume;
      audio.muted = video.muted;
    };
    const unblock = (): void => {
      if (!isBlocked) return;
      isBlocked = false;
      follow();
    };

    for (const name of VIDEO_EVENTS) video.addEventListener(name, follow);
    video.addEventListener("volumechange", copyVolume);
    audio.addEventListener("seeked", follow);
    window.addEventListener("click", unblock);
    window.addEventListener("keydown", unblock);
    copyVolume();
    follow();
    return () => {
      for (const name of VIDEO_EVENTS) video.removeEventListener(name, follow);
      video.removeEventListener("volumechange", copyVolume);
      audio.removeEventListener("seeked", follow);
      window.removeEventListener("click", unblock);
      window.removeEventListener("keydown", unblock);
      audio.pause();
    };
  }, [videoRef, audioRef, url, isOn]);
}
