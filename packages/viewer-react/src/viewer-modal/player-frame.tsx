import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";
import { ChevronsRight, Maximize, Minimize, Pause, Play, RotateCcw, RotateCw, Rows3, Volume2, VolumeX } from "lucide-react";
import type { ReviewProblem, TimelineLaneMark } from "@jittle-lamp/viewer-core";

import { CopyFrameButton } from "./copy-frame";
import { formatClock } from "./format";
import { useFullscreen } from "./fullscreen";
import { StepCaption, StepNavButtons, buildStepSegments } from "./seek-bar";
import { useShortcuts } from "./shortcuts";
import { NUDGE_SECONDS, RecordingTimeline, type TimelineComment } from "./timeline";
import type { ViewerStepChip } from "./types";

// Everything around the <video>: the stage, the timeline and the controls. The native and the
// streaming (video.js) player each bring their own <video> and commands and share this frame.

export type VideoPlayerProps = {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoSrc?: string | null;
  videoDurationHintMs?: number;
  startAtSeconds?: number | null;
  onVideoTimeUpdate: () => void;
  onVideoReady?: () => void;
  onVideoError?: () => void;
  // Video offsets (ms) of the steps, for Skip gaps; see viewer-core deriveGapMarkers.
  gapMarkersMs?: readonly number[];
  // Test-run steps: drawn on the timeline, with previous/next step buttons.
  steps?: readonly ViewerStepChip[];
  activeStepId?: string | null;
  laneMarks?: readonly TimelineLaneMark[];
  problems?: readonly ReviewProblem[];
  onProblemOpen?: (problem: ReviewProblem) => void;
  timelineComments?: readonly TimelineComment[];
  shortcutsEnabled?: boolean;
};

export type PlayerState = {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  rate: number;
  skipGaps: boolean;
};

export type PlayerCommands = {
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setRate: (rate: number) => void;
  setSkipGaps: (enabled: boolean) => void;
};

export function assignVideoRef(ref: React.RefObject<HTMLVideoElement | null>, videoEl: HTMLVideoElement | null): void {
  (ref as { current: HTMLVideoElement | null }).current = videoEl;
}

const PLAYBACK_RATES = [0.5, 1, 1.5, 2];
const AUTO_HIDE_MS = 2400;
const DEFAULT_ASPECT_RATIO = 16 / 10;
const LANES_KEY = "jl-viewer-lanes";
const EMPTY_MARKS: readonly TimelineLaneMark[] = [];
const EMPTY_PROBLEMS: readonly ReviewProblem[] = [];

function useLanesPreference(): [boolean, (next: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(LANES_KEY) === "true";
    } catch {
      return false;
    }
  });
  const update = (next: boolean): void => {
    setOpen(next);
    try {
      window.localStorage.setItem(LANES_KEY, String(next));
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this view.
    }
  };
  return [open, update];
}

// The frame takes the recording's own shape, so a tall or wide page never sits in black bars.
function useAspectRatio(videoRef: React.RefObject<HTMLVideoElement | null>): number {
  const [ratio, setRatio] = useState(DEFAULT_ASPECT_RATIO);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const measure = (): void => {
      if (video.videoWidth > 0 && video.videoHeight > 0) setRatio(video.videoWidth / video.videoHeight);
    };
    measure();
    video.addEventListener("loadedmetadata", measure);
    video.addEventListener("resize", measure);
    return () => {
      video.removeEventListener("loadedmetadata", measure);
      video.removeEventListener("resize", measure);
    };
  }, [videoRef]);
  return ratio;
}

// Full screen only: the controls sit over the video and leave while it plays untouched.
function useAutoHide(active: boolean): { hidden: boolean; wake: () => void } {
  const [hidden, setHidden] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wake = useCallback((): void => {
    if (timer.current) clearTimeout(timer.current);
    setHidden(false);
    if (active) timer.current = setTimeout(() => setHidden(true), AUTO_HIDE_MS);
  }, [active]);
  useEffect(() => {
    wake();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [wake]);
  return { hidden: active && hidden, wake };
}

function StartOverlay(props: { problem: ReviewProblem | null; onPlay: () => void; onProblemOpen: (problem: ReviewProblem) => void }): React.JSX.Element {
  const { problem } = props;
  return (
    <div className="jl-vm-start">
      <button type="button" className="jl-vm-start-play" onClick={props.onPlay}>
        <Play aria-hidden size={15} fill="currentColor" /> Play
      </button>
      {problem ? (
        <button type="button" className="jl-vm-start-problem" onClick={() => props.onProblemOpen(problem)}>
          Go to the problem <span className="jl-vm-num">{formatClock(problem.offsetMs / 1000)}</span>
        </button>
      ) : null}
    </div>
  );
}

function VolumeControl(props: { volume: number; muted: boolean; onVolume: (volume: number) => void; onToggleMute: () => void }): React.JSX.Element {
  const silent = props.muted || props.volume === 0;
  return (
    <span className="jl-vm-volume">
      <button type="button" className="jl-vm-icon" aria-label={silent ? "Unmute" : "Mute"} data-tip={silent ? "Unmute  M" : "Mute  M"} data-tip-side="top" onClick={props.onToggleMute}>
        {silent ? <VolumeX aria-hidden size={17} /> : <Volume2 aria-hidden size={17} />}
      </button>
      <input
        type="range"
        className="jl-vm-volume-range"
        min={0}
        max={1}
        step={0.05}
        value={props.muted ? 0 : props.volume}
        onChange={(event) => props.onVolume(Number(event.currentTarget.value))}
        style={{ "--jl-vm-volume": `${silent ? 0 : props.volume * 100}%` } as React.CSSProperties}
        aria-label="Volume"
      />
    </span>
  );
}

export function PlayerFrame(props: { player: VideoPlayerProps; state: PlayerState; commands: PlayerCommands; children: React.ReactNode }): React.JSX.Element {
  const { player, state, commands } = props;
  const { currentTime, duration, isPlaying } = state;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(wrapperRef);
  const { hidden: controlsHidden, wake } = useAutoHide(isFullscreen && isPlaying);
  const [lanesOpen, setLanesOpen] = useLanesPreference();
  const ratio = useAspectRatio(player.videoRef);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (isPlaying) setStarted(true);
  }, [isPlaying]);

  const segments = useMemo(() => buildStepSegments(player.steps, duration), [player.steps, duration]);
  const problems = player.problems ?? EMPTY_PROBLEMS;
  const hasMarkers = (player.gapMarkersMs?.length ?? 0) > 0;

  const seekBy = (seconds: number): void => commands.seekTo(Math.min(duration, Math.max(0, currentTime + seconds)));
  const stepRate = (direction: -1 | 1): void => {
    const index = PLAYBACK_RATES.indexOf(state.rate);
    const next = PLAYBACK_RATES[Math.min(PLAYBACK_RATES.length - 1, Math.max(0, index + direction))];
    if (next !== undefined) commands.setRate(next);
  };
  const cycleRate = (): void => {
    const index = PLAYBACK_RATES.indexOf(state.rate);
    commands.setRate(PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length] ?? 1);
  };

  useShortcuts(
    {
      " ": commands.togglePlay,
      k: commands.togglePlay,
      ArrowLeft: () => seekBy(-NUDGE_SECONDS),
      ArrowRight: () => seekBy(NUDGE_SECONDS),
      m: commands.toggleMute,
      f: toggleFullscreen,
      "<": () => stepRate(-1),
      ">": () => stepRate(1),
      ...(hasMarkers ? { s: () => commands.setSkipGaps(!state.skipGaps) } : {})
    },
    player.shortcutsEnabled === true
  );

  const openProblem = player.onProblemOpen;
  return (
    <div
      ref={wrapperRef}
      className="jl-vm-player"
      data-playing={isPlaying ? "true" : "false"}
      data-fullscreen={isFullscreen ? "true" : "false"}
      data-controls={controlsHidden ? "hidden" : "visible"}
      onPointerMove={isFullscreen ? wake : undefined}
    >
      <div className="jl-vm-stage">
        <div className="jl-vm-frame" style={{ "--jl-vm-ratio": ratio } as React.CSSProperties}>
          {props.children}
          <button type="button" className="jl-vm-surface" tabIndex={-1} aria-hidden onClick={commands.togglePlay} />
          {!started && !isPlaying && currentTime < 0.1 ? (
            <StartOverlay
              problem={openProblem ? problems[0] ?? null : null}
              onPlay={commands.togglePlay}
              onProblemOpen={(problem) => openProblem?.(problem)}
            />
          ) : null}
        </div>
      </div>

      <div className="jl-vm-controls">
        <RecordingTimeline
          currentTime={currentTime}
          duration={duration}
          marks={player.laneMarks ?? EMPTY_MARKS}
          segments={segments}
          problems={problems}
          comments={player.timelineComments}
          activeStepId={player.activeStepId}
          lanesOpen={lanesOpen}
          onSeekTo={commands.seekTo}
          onProblemOpen={openProblem}
        />
        <div className="jl-vm-bar">
          <button type="button" className="jl-vm-play" aria-label={isPlaying ? "Pause" : "Play"} data-tip={isPlaying ? "Pause  Space" : "Play  Space"} data-tip-side="top" onClick={commands.togglePlay}>
            {isPlaying ? <Pause aria-hidden size={16} fill="currentColor" /> : <Play aria-hidden size={16} fill="currentColor" />}
          </button>
          <button type="button" className="jl-vm-icon" aria-label="Back 5 seconds" data-tip="Back 5 s  ←" data-tip-side="top" onClick={() => seekBy(-NUDGE_SECONDS)}>
            <RotateCcw aria-hidden size={16} />
          </button>
          <button type="button" className="jl-vm-icon" aria-label="Forward 5 seconds" data-tip="Forward 5 s  →" data-tip-side="top" onClick={() => seekBy(NUDGE_SECONDS)}>
            <RotateCw aria-hidden size={16} />
          </button>
          <span className="jl-vm-clock jl-vm-num">
            {formatClock(currentTime)} <span>/ {formatClock(duration)}</span>
          </span>
          <StepNavButtons segments={segments} currentTime={currentTime} onSeekTo={commands.seekTo} />
          <StepCaption segments={segments} currentTime={currentTime} />

          <span className="jl-vm-bar-end">
            {hasMarkers ? (
              <button
                type="button"
                className="jl-vm-icon"
                aria-label="Skip idle gaps"
                aria-pressed={state.skipGaps}
                data-active={state.skipGaps ? "true" : "false"}
                data-tip={state.skipGaps ? "Skipping gaps  S" : "Skip gaps  S"}
                data-tip-side="top"
                onClick={() => commands.setSkipGaps(!state.skipGaps)}
              >
                <ChevronsRight aria-hidden size={18} />
              </button>
            ) : null}
            <button type="button" className="jl-vm-rate jl-vm-num" aria-label={`Playback speed, ${state.rate} times`} data-tip="Speed  < >" data-tip-side="top" onClick={cycleRate}>
              {state.rate}×
            </button>
            <VolumeControl volume={state.volume} muted={state.muted} onVolume={commands.setVolume} onToggleMute={commands.toggleMute} />
            <CopyFrameButton videoRef={player.videoRef} />
            <button
              type="button"
              className="jl-vm-icon"
              aria-label="Show lanes"
              aria-pressed={lanesOpen}
              data-active={lanesOpen ? "true" : "false"}
              data-tip={lanesOpen ? "Hide lanes" : "Show lanes"}
              data-tip-side="top"
              onClick={() => setLanesOpen(!lanesOpen)}
            >
              <Rows3 aria-hidden size={16} />
            </button>
            <button type="button" className="jl-vm-icon" aria-label={isFullscreen ? "Exit full screen" : "Full screen"} data-tip={isFullscreen ? "Exit full screen  F" : "Full screen  F"} data-tip-side="top" onClick={toggleFullscreen}>
              {isFullscreen ? <Minimize aria-hidden size={16} /> : <Maximize aria-hidden size={16} />}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
