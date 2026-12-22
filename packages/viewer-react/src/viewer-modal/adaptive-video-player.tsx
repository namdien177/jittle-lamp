import { useCallback, useEffect, useRef, useState } from "react";
import type * as React from "react";
import videojs from "video.js";
import type Player from "video.js/dist/types/player";

import { useGapSkipper, useSkipGapsPreference } from "./gap-skip";
import { PlayerFrame, assignVideoRef, type VideoPlayerProps } from "./player-frame";
import { videoSourceType } from "./video-source";

/** HLS and DASH recordings, through video.js. The frame and controls are the native player's. */
export function AdaptiveEvidenceVideoPlayer(props: VideoPlayerProps): React.JSX.Element {
  const videoNodeRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<Player | null>(null);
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
    if (!videoEl || playerRef.current) return;

    const player = videojs(videoEl, {
      controls: false,
      fill: true,
      fluid: false,
      responsive: true,
      preload: "metadata",
      bigPlayButton: false,
      controlBar: false,
      liveui: false,
      sources: []
    });
    playerRef.current = player;
    // Set while the skipper itself seeks, so only the reviewer's own seeks hold it back.
    let skipping = false;

    const syncArchivedDuration = (): void => {
      const durationHintMs = latest.current.videoDurationHintMs;
      if (durationHintMs && durationHintMs > 0) {
        const currentDuration = player.duration();
        if (currentDuration === undefined || !Number.isFinite(currentDuration) || currentDuration <= 0) {
          player.duration(durationHintMs / 1000);
        }
        player.removeClass("vjs-live");
        player.removeClass("vjs-liveui");
      }
      const nextDuration = player.duration();
      if (typeof nextDuration === "number" && Number.isFinite(nextDuration)) setDuration(nextDuration);
    };
    const handleTimeUpdate = (): void => {
      const t = player.currentTime();
      if (typeof t === "number" && Number.isFinite(t)) {
        setCurrentTime(t);
        gapSkipper.onTime(t, !player.paused() && !player.seeking(), (seconds) => {
          skipping = true;
          player.currentTime(seconds);
        });
      }
      latest.current.onVideoTimeUpdate();
    };
    const handleSeeking = (): void => {
      if (skipping) {
        skipping = false;
        return;
      }
      gapSkipper.onManualSeek(player.currentTime() ?? 0);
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
      if (startAt > 0) player.currentTime(startAt);
    };
    const handlePlay = (): void => setIsPlaying(true);
    const handlePause = (): void => setIsPlaying(false);
    const handleVolume = (): void => {
      const v = player.volume();
      if (typeof v === "number") setVolume(v);
      setMuted(Boolean(player.muted()));
    };
    const handleRate = (): void => {
      const r = player.playbackRate();
      if (typeof r === "number") setRate(r);
    };
    const handleError = (): void => latest.current.onVideoError?.();

    player.on("timeupdate", handleTimeUpdate);
    player.on("seeking", handleSeeking);
    player.on("seeked", handleTimeUpdate);
    player.on("durationchange", handleDurationChange);
    player.on("loadedmetadata", handleReady);
    player.one("loadedmetadata", seekToStart);
    player.on("play", handlePlay);
    player.on("pause", handlePause);
    player.on("volumechange", handleVolume);
    player.on("ratechange", handleRate);
    player.on("error", handleError);
    handleVolume();

    const { videoRef } = latest.current;
    return () => {
      // Disposing removes every listener with the player.
      player.dispose();
      playerRef.current = null;
      assignVideoRef(videoRef, null);
    };
    // The player is created once per mount; everything it reads goes through refs.
  }, [gapSkipper]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    if (!props.videoSrc) {
      player.reset();
      setIsPlaying(false);
      setCurrentTime(0);
      return;
    }
    if (player.currentSrc() === props.videoSrc) return;
    player.src({ src: props.videoSrc, type: videoSourceType(props.videoSrc) });
    player.load();
  }, [props.videoSrc]);

  const togglePlay = useCallback((): void => {
    const player = playerRef.current;
    if (!player) return;
    if (player.paused()) void player.play();
    else player.pause();
  }, []);

  const seekTo = useCallback((seconds: number): void => {
    setCurrentTime(seconds);
    playerRef.current?.currentTime(seconds);
  }, []);

  const changeVolume = useCallback((next: number): void => {
    playerRef.current?.volume(next);
    playerRef.current?.muted(next === 0);
  }, []);

  const toggleMute = useCallback((): void => {
    const player = playerRef.current;
    if (player) player.muted(!player.muted());
  }, []);

  const changeRate = useCallback((next: number): void => {
    playerRef.current?.playbackRate(next);
  }, []);

  return (
    <PlayerFrame
      player={props}
      state={{ isPlaying, currentTime, duration, volume, muted, rate, skipGaps }}
      commands={{ togglePlay, seekTo, setVolume: changeVolume, toggleMute, setRate: changeRate, setSkipGaps }}
    >
      <div className="jl-vm-video-host" data-vjs-player>
        <video
          ref={(videoEl) => {
            videoNodeRef.current = videoEl;
            assignVideoRef(props.videoRef, videoEl);
          }}
          className="video-js"
          playsInline
          preload="metadata"
        />
      </div>
    </PlayerFrame>
  );
}
