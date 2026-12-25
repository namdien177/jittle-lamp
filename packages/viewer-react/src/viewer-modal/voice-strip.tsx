import { memo, useEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";
import type { ArchiveVoice } from "@jittle-lamp/shared";

import { waveformBarWidth, waveformBars, waveformPath } from "./waveform";

/** What someone said, for the timeline: `isHeard` is false while the voice is turned off. */
export type TimelineVoice = { track: ArchiveVoice; isHeard: boolean };

// Odd, so silence is a crisp line through the middle.
const STRIP_HEIGHT = 17;

export function hasVoiceStrip(track: ArchiveVoice): boolean {
  return track.levels.length > 0 || track.lines.length > 0;
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = (): void => setWidth(Math.round(element.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** When someone talks, and how loud, under the rail. Drawn again only for another recording or size. */
export const VoiceStrip = memo(function VoiceStrip(props: { track: ArchiveVoice; isHeard: boolean; duration: number }): React.JSX.Element {
  const { track, duration } = props;
  const ref = useRef<HTMLSpanElement | null>(null);
  const width = useWidth(ref);
  const path = useMemo(() => {
    const count = Math.floor(width / waveformBarWidth);
    if (count <= 0 || duration <= 0) return "";
    return waveformPath(waveformBars(track, duration * 1000, count), STRIP_HEIGHT);
  }, [track, duration, width]);
  const wave = (
    <svg width={width} height={STRIP_HEIGHT}>
      <path d={path} />
    </svg>
  );
  return (
    <span ref={ref} className="jl-vm-tl-voice" data-heard={props.isHeard ? "true" : "false"} aria-hidden>
      <span className="jl-vm-tl-layer" data-layer="ahead">{wave}</span>
      <span className="jl-vm-tl-layer" data-layer="played">{wave}</span>
    </span>
  );
});
