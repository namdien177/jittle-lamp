import { memo, useMemo, useState } from "react";
import type * as React from "react";
import { Bookmark, MessageSquare } from "lucide-react";
import { timelineLanes, type ReviewProblem, type TimelineLane, type TimelineLaneMark } from "@jittle-lamp/viewer-core";

import { voiceCaptionAt } from "@jittle-lamp/shared";

import { formatClock } from "./format";
import { pct, stepAtTime, type StepSegment } from "./seek-bar";
import { VoiceStrip, hasVoiceStrip, type TimelineVoice } from "./voice-strip";

// The recording at a glance, under the video. Problems and comments are pins above the rail, the
// rail shows progress and step results, and the marks below it show when the user acted and how
// long requests took. Lanes separate the marks by kind when a reviewer wants that. One range input
// over everything does the seeking, so dragging and the keyboard work as in any player.

export const NUDGE_SECONDS = 5;

export type TimelineComment = { id: string; seconds: number; label: string };

type TimelineProps = {
  currentTime: number;
  duration: number;
  marks: readonly TimelineLaneMark[];
  segments: readonly StepSegment[];
  problems: readonly ReviewProblem[];
  /** Undefined where nobody can comment; an empty list keeps their row free. */
  comments: readonly TimelineComment[] | undefined;
  activeStepId?: string | null | undefined;
  lanesOpen: boolean;
  /** Undefined for a recording without a voice. */
  voice?: TimelineVoice | undefined;
  onSeekTo: (seconds: number) => void;
  onProblemOpen?: ((problem: ReviewProblem) => void) | undefined;
};

export type TimelinePin<Entry> = { id: string; ratio: number; entries: Entry[] };

/** Pins that would overlap become one pin that stands for all of them. */
export function clusterPins<Entry extends { id: string; seconds: number }>(entries: readonly Entry[], duration: number, minGap = 0.016): TimelinePin<Entry>[] {
  if (duration <= 0) return [];
  const pins: TimelinePin<Entry>[] = [];
  for (const entry of [...entries].sort((a, b) => a.seconds - b.seconds)) {
    const ratio = Math.min(1, Math.max(0, entry.seconds / duration));
    const previous = pins.at(-1);
    if (previous && ratio - previous.ratio < minGap) {
      previous.entries.push(entry);
      continue;
    }
    pins.push({ id: entry.id, ratio, entries: [entry] });
  }
  return pins;
}

/** What happened around the pointer, worst first, for the hover readout. */
export function marksNear(marks: readonly TimelineLaneMark[], seconds: number, windowSeconds: number, limit = 3): TimelineLaneMark[] {
  const from = (seconds - windowSeconds) * 1000;
  const to = (seconds + windowSeconds) * 1000;
  let low = 0;
  let high = marks.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (marks[middle]!.offsetMs < from) low = middle + 1;
    else high = middle;
  }
  const near: TimelineLaneMark[] = [];
  for (let index = low; index < marks.length && marks[index]!.offsetMs <= to; index += 1) {
    // The readout says the whole line of that moment, not only where one starts.
    if (marks[index]!.lane !== "voice") near.push(marks[index]!);
  }
  const rank = { error: 0, warn: 1, info: 2, debug: 3 } as const;
  // Between equals, what the user did explains more than a request.
  const lane = { actions: 0, markers: 1, console: 2, network: 3, voice: 4 } as const;
  return near
    .sort((a, b) => rank[a.severity] - rank[b.severity] || lane[a.lane] - lane[b.lane] || a.offsetMs - b.offsetMs)
    .slice(0, limit)
    .sort((a, b) => a.offsetMs - b.offsetMs);
}

function markStyle(mark: TimelineLaneMark, durationMs: number): React.CSSProperties {
  const left = `${(mark.offsetMs / durationMs) * 100}%`;
  // A tick for a moment; a bar for anything that took time.
  if (!mark.durationMs || mark.durationMs <= 0) return { left };
  return { left, width: `${(mark.durationMs / durationMs) * 100}%` };
}

function LaneMark(props: { mark: TimelineLaneMark; durationMs: number }): React.JSX.Element {
  const { mark } = props;
  if (mark.lane === "markers") {
    return (
      <span className="jl-vm-tl-marker" data-severity={mark.severity} style={markStyle(mark, props.durationMs)}>
        <Bookmark aria-hidden size={11} strokeWidth={2.25} />
      </span>
    );
  }
  return (
    <span
      className="jl-vm-tl-mark"
      data-lane={mark.lane}
      data-severity={mark.severity}
      data-span={mark.durationMs && mark.durationMs > 0 ? "true" : "false"}
      style={markStyle(mark, props.durationMs)}
    />
  );
}

// Marks past the end of the video (a request still open at stop) have nowhere to go.
function groupMarksByLane(marks: readonly TimelineLaneMark[], durationMs: number): Map<TimelineLane, TimelineLaneMark[]> {
  const groups = new Map<TimelineLane, TimelineLaneMark[]>();
  for (const mark of marks) {
    if (mark.offsetMs > durationMs) continue;
    const group = groups.get(mark.lane) ?? [];
    // Overlapping request bars of the same colour cover one continuous interval.
    // Coalesce only the paint work. Each request stays available in the list and search.
    const previous = group.at(-1);
    if (mark.lane === "network" && mark.durationMs && previous?.durationMs &&
        previous.severity === mark.severity && mark.offsetMs >= previous.offsetMs &&
        mark.offsetMs <= previous.offsetMs + previous.durationMs) {
      const durationMs = Math.max(previous.durationMs, mark.offsetMs + mark.durationMs - previous.offsetMs);
      group[group.length - 1] = { ...previous, durationMs };
      continue;
    }
    group.push(mark);
    groups.set(mark.lane, group);
  }
  return groups;
}

// Redrawn only when the recording changes, not on every time update.
const LaneRows = memo(function LaneRows(props: { marks: readonly TimelineLaneMark[]; duration: number }): React.JSX.Element {
  const durationMs = props.duration * 1000;
  const byLane = groupMarksByLane(props.marks, durationMs);
  return (
    <span className="jl-vm-tl-lanes" aria-hidden>
      {timelineLanes.map(({ lane }) => (
        <span key={lane} className="jl-vm-tl-lane" data-lane={lane}>
          {(byLane.get(lane) ?? []).map((mark) => (
            <LaneMark key={mark.id} mark={mark} durationMs={durationMs} />
          ))}
        </span>
      ))}
    </span>
  );
});

const Rail = memo(function Rail(props: { segments: readonly StepSegment[]; duration: number; activeStepId?: string | null | undefined }): React.JSX.Element {
  const { segments, duration } = props;
  if (segments.length === 0) return <span className="jl-vm-tl-seg" style={{ left: 0, width: "100%" }} />;
  return (
    <>
      {segments.map((segment) => (
        <span
          key={segment.step.stepId}
          className="jl-vm-tl-seg"
          data-status={segment.step.status}
          data-active={segment.step.stepId === props.activeStepId ? "true" : "false"}
          style={{ left: pct(segment.startSeconds, duration), width: pct(segment.endSeconds - segment.startSeconds, duration) }}
        />
      ))}
    </>
  );
});

function pinEdge(ratio: number): "start" | "middle" | "end" {
  if (ratio < 0.18) return "start";
  if (ratio > 0.82) return "end";
  return "middle";
}

// A request's label is its full address; the path is the part that tells requests apart.
function shortMarkLabel(mark: TimelineLaneMark): string {
  if (mark.lane !== "network") return mark.label;
  return mark.label.replace(/https?:\/\/[^/\s]+/, "");
}

function SeekTip(props: { ratio: number; seconds: number; duration: number; segments: readonly StepSegment[]; marks: readonly TimelineLaneMark[]; voice?: TimelineVoice | undefined }): React.JSX.Element {
  const segment = stepAtTime(props.segments, props.seconds);
  const step = segment && props.seconds <= segment.endSeconds + 0.05 ? segment.step : null;
  const said = props.voice ? voiceCaptionAt(props.voice.track.lines, props.seconds * 1000) : null;
  const near = marksNear(props.marks, props.seconds, Math.max(0.25, props.duration * 0.008));
  return (
    <span className="jl-vm-tl-tip" style={{ left: `${props.ratio * 100}%` }} data-edge={pinEdge(props.ratio)} aria-hidden>
      <span className="jl-vm-tl-tip-time">{formatClock(props.seconds)}</span>
      {step ? <span className="jl-vm-tl-tip-line" data-severity={step.status === "failed" ? "error" : "info"}>{`${step.ordinal}. ${step.label}`}</span> : null}
      {said ? <q className="jl-vm-tl-tip-said" lang={props.voice?.track.language ?? undefined}>{said.text}</q> : null}
      {near.map((mark) => (
        <span key={mark.id} className="jl-vm-tl-tip-line" data-severity={mark.severity}>{shortMarkLabel(mark)}</span>
      ))}
    </span>
  );
}

export function RecordingTimeline(props: TimelineProps): React.JSX.Element {
  const [hover, setHover] = useState<{ ratio: number; seconds: number } | null>(null);
  const { duration, segments, marks, problems, comments, onProblemOpen } = props;
  const clamped = Math.min(props.currentTime, duration || props.currentTime);
  const stepText = segments.length > 0 ? `, step ${stepAtTime(segments, props.currentTime)?.step.ordinal ?? "none"}` : "";
  const strip = props.voice && hasVoiceStrip(props.voice.track) ? props.voice : null;
  const problemPins = useMemo(
    () => clusterPins(problems.map((problem) => ({ id: problem.id, seconds: problem.offsetMs / 1000, problem })), duration),
    [problems, duration]
  );
  const commentPins = useMemo(() => clusterPins(comments ?? [], duration), [comments, duration]);

  const trackHover = (event: React.PointerEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    // Nothing to read out before the video reports its length.
    if (rect.width <= 0 || duration <= 0) return;
    // A pin says what it is itself.
    if (event.target instanceof Element && event.target.closest(".jl-vm-tl-pin")) {
      setHover(null);
      return;
    }
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setHover({ ratio, seconds: ratio * duration });
  };

  const nudgeByKey = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    // Other keys keep the range input's own behaviour (Home, End, Page Up/Down).
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    props.onSeekTo(Math.min(duration, Math.max(0, props.currentTime + direction * NUDGE_SECONDS)));
  };

  return (
    <div className="jl-vm-tl" data-lanes={props.lanesOpen ? "true" : "false"} data-comments={comments ? "true" : "false"} style={{ "--jl-vm-progress": pct(clamped, duration) } as React.CSSProperties}>
      {props.lanesOpen ? (
        <span className="jl-vm-tl-labels" aria-hidden>
          {strip ? <span>Voice</span> : null}
          {timelineLanes.map(({ lane, label }) => (
            <span key={lane}>{label}</span>
          ))}
        </span>
      ) : null}
      <div className="jl-vm-tl-track" onPointerMove={trackHover} onPointerLeave={() => setHover(null)}>
        <span className="jl-vm-tl-rail" aria-hidden>
          <span className="jl-vm-tl-layer" data-layer="ahead"><Rail segments={segments} duration={duration} activeStepId={props.activeStepId} /></span>
          <span className="jl-vm-tl-layer" data-layer="played"><Rail segments={segments} duration={duration} activeStepId={props.activeStepId} /></span>
        </span>
        {strip ? <VoiceStrip track={strip.track} isHeard={strip.isHeard} duration={duration} /> : null}
        {duration > 0 ? <LaneRows marks={marks} duration={duration} /> : null}
        <span className="jl-vm-tl-head" aria-hidden />
        <input
          type="range"
          className="jl-vm-tl-input"
          min={0}
          max={duration || 0}
          step="any"
          value={clamped}
          onChange={(event) => props.onSeekTo(Number(event.currentTarget.value))}
          onKeyDown={nudgeByKey}
          aria-label="Seek"
          aria-valuetext={`${formatClock(props.currentTime)} of ${formatClock(duration)}${stepText}`}
        />
        <div className="jl-vm-tl-pins">
          {commentPins.map((pin) => (
            <button
              key={pin.id}
              type="button"
              className="jl-vm-tl-pin"
              data-kind="comment"
              style={{ left: `${pin.ratio * 100}%` }}
              aria-label={`Go to ${pin.entries.length === 1 ? "comment" : `${pin.entries.length} comments`} at ${formatClock(pin.entries[0]!.seconds)}`}
              data-tip={pin.entries.length === 1 ? pin.entries[0]!.label : `${pin.entries.length} comments`}
              data-tip-side="top"
              onClick={() => props.onSeekTo(pin.entries[0]!.seconds)}
            >
              <MessageSquare aria-hidden size={11} fill="currentColor" strokeWidth={0} />
            </button>
          ))}
          {problemPins.map((pin) => {
            const first = pin.entries[0]!;
            const label = pin.entries.length === 1 ? first.problem.title : `${first.problem.title}, and ${pin.entries.length - 1} more`;
            return (
              <button
                key={pin.id}
                type="button"
                className="jl-vm-tl-pin"
                data-kind="problem"
                data-severity={first.problem.severity}
                style={{ left: `${pin.ratio * 100}%` }}
                aria-label={`Go to problem at ${formatClock(first.seconds)}: ${label}`}
                data-tip={label}
                data-tip-side="top"
                onClick={() => {
                  if (onProblemOpen) onProblemOpen(first.problem);
                  else props.onSeekTo(first.seconds);
                }}
              />
            );
          })}
        </div>
        {hover ? <SeekTip ratio={hover.ratio} seconds={hover.seconds} duration={duration} segments={segments} marks={marks} voice={props.voice} /> : null}
      </div>
    </div>
  );
}
