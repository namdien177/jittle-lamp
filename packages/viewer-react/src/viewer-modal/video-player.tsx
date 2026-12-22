import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type * as React from "react";

import { useGapSkipper, useSkipGapsPreference } from "./gap-skip";
import { PlayerFrame, assignVideoRef, type VideoPlayerProps } from "./player-frame";
import { videoSourceType } from "./video-source";

import { seekVideo } from "../seek-video";

export type { VideoPlayerProps } from "./player-frame";

// video.js is only fetched for streamed recordings; everything else plays in a plain <video>.
const AdaptivePlayer = lazy(() => import("./adaptive-video-player").then(module => ({ default: module.AdaptiveEvidenceVideoPlayer })));

export function EvidenceVideoPlayer(props: VideoPlayerProps): React.JSX.Element {
  const type = videoSourceType(props.videoSrc);
  if (type.includes("mpegURL") || type.includes("dash+xml")) {
    return <Suspense fallback={<div className="jl-vm-player" role="status">Loading stream…</div>}><AdaptivePlayer {...props} /></Suspense>;
  }
  return <NativeEvidenceVideoPlayer {...props} />;
}

function NativeEvidenceVideoPlayer(props: VideoPlayerProps): React.JSX.Element {
  const videoNodeRef = useRef<HTMLVideoElement | null>(null);
  const latest = useRef(props);
  // Keep the latest props readable from the long-lived player event handlers
  // without re-creating the player. Written after commit, never during render.
  useEffect(() => {
    latest.current = props;
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [skipGaps, setSkipGaps] = useSkipGapsPreference();
  const gapSkipper = useGapSkipper(props.gapMarkersMs, skipGaps);

  useEffect(() => {
    const videoEl = videoNodeRef.current;
    if (!videoEl) return;
    const player = videoEl;
    assignVideoRef(latest.current.videoRef, videoEl);
    // Set while the skipper itself seeks, so only the reviewer's own seeks hold it back.
    let skipping = false;

    const syncArchivedDuration = (): void => {
      const actual = player.duration;
      const hint = (latest.current.videoDurationHintMs ?? 0) / 1000;
      setDuration(Number.isFinite(actual) && actual > 0 ? actual : hint);
    };
    const handleTimeUpdate = (): void => {
      const t = player.currentTime;
      if (typeof t === "number" && Number.isFinite(t)) {
        setCurrentTime(t);
        gapSkipper.onTime(t, !player.paused && !player.seeking, (seconds) => {
          skipping = true;
          void seekVideo(player, seconds).catch(() => latest.current.onVideoError?.());
        });
      }
      latest.current.onVideoTimeUpdate();
    };
    // Rows, problems and comments move the video directly; the skipper must not jump away from
    // the moment they chose.
    const handleSeeking = (): void => {
      if (skipping) {
        skipping = false;
        return;
      }
      gapSkipper.onManualSeek(player.currentTime);
    };
    const handleDurationChange = (): void => {
      syncArchivedDuration();
      handleTimeUpdate();
    };
    const handleReady = (): void => {
      handleDurationChange();
      latest.current.onVideoReady?.();
    };
    const seekToStart = (): void => {
      const startAt = latest.current.startAtSeconds ?? 0;
      if (startAt > 0) void seekVideo(player, startAt).catch(() => latest.current.onVideoError?.());
    };
    const handlePlay = (): void => setIsPlaying(true);
    const handlePause = (): void => setIsPlaying(false);
    const handleVolume = (): void => {
      setVolume(player.volume);
      setMuted(player.muted);
    };
    const handleRate = (): void => setRate(player.playbackRate);
    const handleError = (): void => latest.current.onVideoError?.();

    player.addEventListener("timeupdate", handleTimeUpdate);
    player.addEventListener("seeking", handleSeeking);
    player.addEventListener("seeked", handleTimeUpdate);
    player.addEventListener("durationchange", handleDurationChange);
    player.addEventListener("loadedmetadata", handleReady);
    // A link's start time applies to the first load only, not when a signed URL is renewed.
    player.addEventListener("loadedmetadata", seekToStart, { once: true });
    player.addEventListener("play", handlePlay);
    player.addEventListener("pause", handlePause);
    player.addEventListener("volumechange", handleVolume);
    player.addEventListener("ratechange", handleRate);
    player.addEventListener("error", handleError);
    handleVolume();
    syncArchivedDuration();

    const { videoRef } = latest.current;
    return () => {
      player.removeEventListener("timeupdate", handleTimeUpdate);
      player.removeEventListener("seeking", handleSeeking);
      player.removeEventListener("seeked", handleTimeUpdate);
      player.removeEventListener("durationchange", handleDurationChange);
      player.removeEventListener("loadedmetadata", handleReady);
      player.removeEventListener("loadedmetadata", seekToStart);
      player.removeEventListener("play", handlePlay);
      player.removeEventListener("pause", handlePause);
      player.removeEventListener("volumechange", handleVolume);
      player.removeEventListener("ratechange", handleRate);
      player.removeEventListener("error", handleError);
      player.pause();
      assignVideoRef(videoRef, null);
    };
    // The video and listeners live for this mount; everything they read goes through refs.
  }, [gapSkipper]);

  const togglePlay = useCallback((): void => {
    const player = videoNodeRef.current;
    if (!player) return;
    if (player.paused) void player.play().catch(() => latest.current.onVideoError?.());
    else player.pause();
  }, []);

  const seekTo = useCallback((seconds: number): void => {
    const player = videoNodeRef.current;
    setCurrentTime(seconds);
    if (player) void seekVideo(player, seconds).catch(() => latest.current.onVideoError?.());
  }, []);

  const changeVolume = useCallback((next: number): void => {
    const player = videoNodeRef.current;
    if (!player) return;
    player.volume = next;
    player.muted = next === 0;
  }, []);

  const toggleMute = useCallback((): void => {
    const player = videoNodeRef.current;
    if (player) player.muted = !player.muted;
  }, []);

  const changeRate = useCallback((next: number): void => {
    const player = videoNodeRef.current;
    if (player) player.playbackRate = next;
  }, []);

  return (
    <PlayerFrame
      player={props}
      state={{ isPlaying, currentTime, duration, volume, muted, rate, skipGaps }}
      commands={{ togglePlay, seekTo, setVolume: changeVolume, toggleMute, setRate: changeRate, setSkipGaps }}
    >
      <div className="jl-vm-video-host">
        <video
          ref={(videoEl) => {
            videoNodeRef.current = videoEl;
            assignVideoRef(props.videoRef, videoEl);
          }}
          className="vjs-tech"
          src={props.videoSrc ?? undefined}
          playsInline
          preload="metadata"
        />
      </div>
    </PlayerFrame>
  );
}
