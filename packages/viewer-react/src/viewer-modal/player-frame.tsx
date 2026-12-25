import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";
import { Captions, ChevronsRight, Maximize, Mic, MicOff, Minimize, Pause, Play, RotateCcw, RotateCw, Rows3, Volume2, VolumeX } from "lucide-react";
import type { ArchiveVoice, VoiceLine } from "@jittle-lamp/shared";
import type { ReviewProblem, TimelineLaneMark } from "@jittle-lamp/viewer-core";

import { Caption } from "./caption";
import { CopyFrameButton } from "./copy-frame";
import { formatClock } from "./format";
import { useFullscreen } from "./fullscreen";
import { StepCaption, StepNavButtons, buildStepSegments } from "./seek-bar";
import { useShortcuts } from "./shortcuts";
import { useStoredToggle } from "./stored-toggle";
import { NUDGE_SECONDS, RecordingTimeline, type TimelineComment } from "./timeline";
import type { ViewerStepChip } from "./types";
import { useVoiceCaption } from "./voice-caption";
import { useVoiceFile, useVoiceTrack, type LoadVoice } from "./voice-track";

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
  voice?: ArchiveVoice | null;
  loadVoice?: LoadVoice | null;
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
const VOICE_KEY = "jl-viewer-voice";
const SUBTITLES_KEY = "jl-viewer-subtitles";
const VOICE_MIME_TYPE = "audio/webm";
const NO_LINES: readonly VoiceLine[] = [];
const EMPTY_MARKS: readonly TimelineLaneMark[] = [];
const EMPTY_PROBLEMS: readonly ReviewProblem[] = [];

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

/** Tells the subtitles how much of a full screen the controls cover. */
function useControlsHeight(wrapperRef: React.RefObject<HTMLElement | null>, isFullscreen: boolean): React.RefObject<HTMLDivElement | null> {
  const controlsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls || !isFullscreen) return;
    const measure = (): void => wrapperRef.current?.style.setProperty("--jl-vm-controls-height", `${controls.offsetHeight}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(controls);
    return () => observer.disconnect();
  }, [wrapperRef, isFullscreen]);
  return controlsRef;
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

function VoiceButton(props: { isHeard: boolean; hasFailed: boolean; onPress: () => void }): React.JSX.Element {
  const Icon = props.isHeard ? Mic : MicOff;
  let tip = props.isHeard ? "Turn voice off  V" : "Turn voice on  V";
  if (props.hasFailed) tip = "The voice did not load. Try again  V";
  return (
    <button type="button" className="jl-vm-icon" aria-label="Voice" aria-pressed={props.isHeard} data-active={props.isHeard ? "true" : "false"} data-tip={tip} data-tip-side="top" onClick={props.onPress}>
      <Icon aria-hidden size={16} />
    </button>
  );
}

function SubtitlesButton(props: { isOn: boolean; onPress: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      className="jl-vm-icon"
      aria-label="Subtitles"
      aria-pressed={props.isOn}
      data-active={props.isOn ? "true" : "false"}
      data-tip={props.isOn ? "Hide subtitles  T" : "Show subtitles  T"}
      data-tip-side="top"
      onClick={props.onPress}
    >
      <Captions aria-hidden size={17} />
    </button>
  );
}

export function PlayerFrame(props: { player: VideoPlayerProps; state: PlayerState; commands: PlayerCommands; children: React.ReactNode }): React.JSX.Element {
  const { player, state, commands } = props;
  const { currentTime, duration, isPlaying } = state;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(wrapperRef);
  const { hidden: controlsHidden, wake } = useAutoHide(isFullscreen && isPlaying);
  const [lanesOpen, setLanesOpen] = useStoredToggle(LANES_KEY, false);
  const ratio = useAspectRatio(player.videoRef);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (isPlaying) setStarted(true);
  }, [isPlaying]);

  const voice = player.voice ?? null;
  const loadVoice = player.loadVoice ?? null;
  const lines = voice?.lines ?? NO_LINES;
  const hasLines = lines.length > 0;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isVoiceOn, setVoiceOn] = useStoredToggle(VOICE_KEY, true);
  const [areSubtitlesOn, setSubtitlesOn] = useStoredToggle(SUBTITLES_KEY, true);
  const voiceFile = useVoiceFile(loadVoice, voice?.mimeType ?? VOICE_MIME_TYPE, isVoiceOn);
  useVoiceTrack({ videoRef: player.videoRef, audioRef, url: voiceFile.url, voice, isOn: isVoiceOn });
  const caption = useVoiceCaption(player.videoRef, lines, areSubtitlesOn);
  const controlsRef = useControlsHeight(wrapperRef, isFullscreen && hasLines);
  const isVoiceHeard = isVoiceOn && loadVoice !== null && !voiceFile.failed;
  const timelineVoice = useMemo(() => (voice ? { track: voice, isHeard: isVoiceHeard } : undefined), [voice, isVoiceHeard]);
  const pressVoice = (): void => {
    // Whoever presses it after a failure wants to hear the voice.
    if (voiceFile.failed) {
      voiceFile.retry();
      setVoiceOn(true);
      return;
    }
    setVoiceOn(!isVoiceOn);
  };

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
      ...(loadVoice ? { v: pressVoice } : {}),
      ...(hasLines ? { t: () => setSubtitlesOn(!areSubtitlesOn) } : {}),
      ...(hasMarkers ? { s: () => commands.setSkipGaps(!state.skipGaps) } : {})
    },
    player.shortcutsEnabled === true
  );

  const openProblem = player.onProblemOpen;
  const isAtStart = !started && !isPlaying && currentTime < 0.1;
  return (
    <div
      ref={wrapperRef}
      className="jl-vm-player"
      data-playing={isPlaying ? "true" : "false"}
      data-fullscreen={isFullscreen ? "true" : "false"}
      data-controls={controlsHidden ? "hidden" : "visible"}
      data-voice={loadVoice || hasLines ? "true" : undefined}
      onPointerMove={isFullscreen ? wake : undefined}
    >
      <div className="jl-vm-stage">
        <div className="jl-vm-frame" style={{ "--jl-vm-ratio": ratio } as React.CSSProperties}>
          {props.children}
          <button type="button" className="jl-vm-surface" tabIndex={-1} aria-hidden onClick={commands.togglePlay} />
          {caption && !isAtStart ? <Caption line={caption} language={voice?.language ?? null} /> : null}
          {isAtStart ? (
            <StartOverlay
              problem={openProblem ? problems[0] ?? null : null}
              onPlay={commands.togglePlay}
              onProblemOpen={(problem) => openProblem?.(problem)}
            />
          ) : null}
        </div>
      </div>

      {voiceFile.url ? <audio ref={audioRef} src={voiceFile.url} preload="auto" onError={voiceFile.onError} /> : null}
      <div className="jl-vm-controls" ref={controlsRef}>
        <RecordingTimeline
          currentTime={currentTime}
          duration={duration}
          marks={player.laneMarks ?? EMPTY_MARKS}
          segments={segments}
          problems={problems}
          comments={player.timelineComments}
          activeStepId={player.activeStepId}
          lanesOpen={lanesOpen}
          voice={timelineVoice}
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
            {loadVoice ? <VoiceButton isHeard={isVoiceHeard} hasFailed={voiceFile.failed} onPress={pressVoice} /> : null}
            {hasLines ? <SubtitlesButton isOn={areSubtitlesOn} onPress={() => setSubtitlesOn(!areSubtitlesOn)} /> : null}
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
