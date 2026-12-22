import type * as React from "react";
import { SkipBack, SkipForward } from "lucide-react";

import type { ViewerStepChip } from "./types";

// Test-run steps on the timeline. The rail is split into one segment per step, so a reviewer sees
// where each step sits in the recording and which one failed before pressing play.

export type StepSegment = {
  step: ViewerStepChip;
  startSeconds: number;
  endSeconds: number;
};

// A step without an end runs until the next step starts, the last one to the end of the video.
export function buildStepSegments(steps: readonly ViewerStepChip[] | undefined, durationSeconds: number): StepSegment[] {
  if (!steps || steps.length === 0 || durationSeconds <= 0) return [];
  const ordered = [...steps].sort((a, b) => a.startMs - b.startMs);
  return ordered.flatMap((step, index) => {
    const startSeconds = Math.min(step.startMs / 1000, durationSeconds);
    const nextStart = ordered[index + 1]?.startMs;
    const endMs = step.endMs ?? nextStart ?? durationSeconds * 1000;
    const endSeconds = Math.min(Math.max(endMs / 1000, startSeconds), durationSeconds);
    if (startSeconds >= durationSeconds) return [];
    return [{ step, startSeconds, endSeconds }];
  });
}

/** The step playing at `seconds`: the last one that started at or before it. */
export function stepAtTime(segments: readonly StepSegment[], seconds: number): StepSegment | null {
  let found: StepSegment | null = null;
  for (const segment of segments) {
    if (segment.startSeconds <= seconds + 0.05) found = segment;
    else break;
  }
  return found;
}

// Previous restarts the current step once it has played a moment, like a music player's back
// button; pressed right at a step start it goes one step further back.
export function adjacentStepStart(segments: readonly StepSegment[], seconds: number, direction: -1 | 1): number | null {
  if (direction === 1) return segments.find((segment) => segment.startSeconds > seconds + 0.05)?.startSeconds ?? null;
  const started = segments.filter((segment) => segment.startSeconds <= seconds + 0.05);
  const current = started.at(-1);
  if (!current) return null;
  if (seconds - current.startSeconds > 1.5) return current.startSeconds;
  return started.at(-2)?.startSeconds ?? 0;
}

export function pct(seconds: number, duration: number): string {
  return `${duration > 0 ? (seconds / duration) * 100 : 0}%`;
}

export function StepNavButtons(props: { segments: readonly StepSegment[]; currentTime: number; onSeekTo: (seconds: number) => void }): React.JSX.Element | null {
  if (props.segments.length === 0) return null;
  const previous = adjacentStepStart(props.segments, props.currentTime, -1);
  const next = adjacentStepStart(props.segments, props.currentTime, 1);
  return (
    <>
      <button
        type="button"
        className="jl-vm-icon"
        aria-label="Previous step"
        data-tip="Previous step"
        data-tip-side="top"
        disabled={previous === null}
        onClick={() => previous !== null && props.onSeekTo(previous)}
      >
        <SkipBack aria-hidden size={16} fill="currentColor" />
      </button>
      <button
        type="button"
        className="jl-vm-icon"
        aria-label="Next step"
        data-tip="Next step"
        data-tip-side="top"
        disabled={next === null}
        onClick={() => next !== null && props.onSeekTo(next)}
      >
        <SkipForward aria-hidden size={16} fill="currentColor" />
      </button>
    </>
  );
}

/** The step under the playhead, beside the time. */
export function StepCaption(props: { segments: readonly StepSegment[]; currentTime: number }): React.JSX.Element | null {
  const current = stepAtTime(props.segments, props.currentTime);
  if (!current) return null;
  return (
    <span className="jl-vm-step-caption" data-status={current.step.status}>
      <span className="jl-vm-step-caption-index">Step {current.step.ordinal}</span>
      <span className="jl-vm-step-caption-label">{current.step.label}</span>
    </span>
  );
}
