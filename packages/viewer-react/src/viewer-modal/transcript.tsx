import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type * as React from "react";
import { Copy, Download } from "lucide-react";
import type { VoiceLine } from "@jittle-lamp/shared";

import { FollowButton } from "./follow-button";
import { formatRowTime } from "./format";
import { useShortcuts } from "./shortcuts";
import type { RowClickModifiers, ViewerModalProps, ViewerModalRow } from "./types";

// What was said, as text to read. Every line is in the page, so the browser's own search finds it
// too; the ones out of view are not laid out (styles/voice.ts), which keeps an hour of talk smooth.

// Speakers breathe for less than this between two lines of one thought.
const PAUSE_MS = 1500;

export type TextPart = { text: string; isMatch: boolean };

/** Splits a line around what was searched for. */
export function splitMatches(text: string, query: string): TextPart[] {
  const words = query.trim();
  if (!words) return [{ text, isMatch: false }];
  const pattern = new RegExp(`(${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "giu");
  // A capture group puts the matches at the odd places.
  return text
    .split(pattern)
    .map((part, index) => ({ text: part, isMatch: index % 2 === 1 }))
    .filter((part) => part.text !== "");
}

/** The transcript to paste somewhere else. */
export function transcriptText(lines: readonly VoiceLine[]): string {
  return lines.map((line) => `${formatRowTime(line.startMs)} ${line.text}`).join("\n");
}

const Line = memo(function Line(props: {
  row: ViewerModalRow;
  query: string;
  active: boolean;
  tabbable: boolean;
  afterPause: boolean;
  onOpen: (row: ViewerModalRow, event: RowClickModifiers) => void;
}): React.JSX.Element {
  const { row } = props;
  return (
    <button
      type="button"
      className="jl-vm-line"
      tabIndex={props.tabbable ? 0 : -1}
      data-item-id={row.id}
      data-active={props.active ? "true" : "false"}
      data-after-pause={props.afterPause ? "true" : "false"}
      aria-current={props.active ? "true" : undefined}
      onClick={(event) => props.onOpen(row, event)}
    >
      <span className="jl-vm-line-time jl-vm-num">{formatRowTime(row.offsetMs)}</span>
      <span className="jl-vm-line-text">
        {splitMatches(row.label, props.query).map((part, index) => (part.isMatch ? <mark key={index}>{part.text}</mark> : part.text))}
      </span>
    </button>
  );
});

function isAfterPause(row: ViewerModalRow, previous: ViewerModalRow | undefined): boolean {
  if (!previous) return false;
  return row.offsetMs - (previous.offsetMs + (previous.durationMs ?? 0)) >= PAUSE_MS;
}

export function Transcript(props: ViewerModalProps & { shortcutsEnabled: boolean }): React.JSX.Element {
  const { rows, activeItemId, autoFollow, onUserScroll } = props;
  const localRef = useRef<HTMLDivElement | null>(null);
  const listRef = props.timelineRef ?? localRef;
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  // The host's handler changes with every update; the lines must not redraw for that.
  const open = useCallback((row: ViewerModalRow, event: RowClickModifiers): void => latest.current.onItemClick(row, event), []);

  const lineOf = (id: string): HTMLElement | null => listRef.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`) ?? null;
  const reveal = (id: string): void => {
    const list = listRef.current;
    const line = lineOf(id);
    if (!list || !line) return;
    const view = list.getBoundingClientRect();
    const place = line.getBoundingClientRect();
    if (place.top >= view.top && place.bottom <= view.bottom) return;
    list.scrollTop += place.top - view.top - view.height / 3;
  };
  // Keep the line being said on screen.
  useLayoutEffect(() => {
    if (autoFollow && activeItemId !== null) reveal(activeItemId);
  }, [activeItemId, autoFollow, rows]);

  const move = (direction: -1 | 1): void => {
    const focused = document.activeElement instanceof HTMLElement && listRef.current?.contains(document.activeElement) ? document.activeElement.dataset.itemId : undefined;
    const from = rows.findIndex((row) => row.id === (focused ?? activeItemId));
    const target = rows[from + direction];
    if (!target) return;
    props.onItemMove(target);
    reveal(target.id);
    if (focused !== undefined) lineOf(target.id)?.focus({ preventScroll: true });
  };
  useShortcuts({ ArrowDown: () => move(1), ArrowUp: () => move(-1) }, props.shortcutsEnabled);

  const tabbableId = rows.some((row) => row.id === activeItemId) ? activeItemId : rows[0]?.id;
  const emptyMessage = props.searchQuery.trim() ? "Nothing matches." : "No transcript lines yet.";
  return (
    <div className="jl-vm-stream jl-vm-stream-transcript">
      {props.transcriptBanner ? <div className="jl-vm-transcript-banner">{props.transcriptBanner}</div> : null}
      <div
        className="jl-vm-list jl-vm-transcript"
        ref={listRef}
        role="group"
        aria-label="Transcript"
        lang={props.voice?.language ?? undefined}
        onKeyDown={(event) => {
          // Native paging scrolls the list without firing wheel or pointer events.
          if (["Home", "End", "PageUp", "PageDown"].includes(event.key)) onUserScroll?.();
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          move(event.key === "ArrowDown" ? 1 : -1);
        }}
        onWheel={() => onUserScroll?.()}
        onTouchMove={() => onUserScroll?.()}
        onPointerDown={(event) => {
          // A press on the list itself (not on a line) is a scrollbar drag.
          if (event.target === event.currentTarget) onUserScroll?.();
        }}
      >
        {rows.length === 0 ? <p className="jl-vm-empty">{emptyMessage}</p> : null}
        {rows.map((row, index) => (
          <Line
            key={row.id}
            row={row}
            query={props.searchQuery}
            active={row.id === activeItemId}
            tabbable={row.id === tabbableId}
            afterPause={isAfterPause(row, rows[index - 1])}
            onOpen={open}
          />
        ))}
      </div>
      {autoFollow || rows.length === 0 ? null : <FollowButton onFollow={props.onAutoFollowToggle} />}
    </div>
  );
}

/** What can be taken away from the transcript, beside its search. */
export function TranscriptActions(props: ViewerModalProps): React.JSX.Element {
  const lines = props.voice?.lines ?? [];
  return (
    <>
      <button type="button" className="jl-vm-icon" aria-label="Copy transcript" data-tip="Copy transcript" onClick={() => props.onCopy(transcriptText(lines), "transcript")}>
        <Copy aria-hidden size={15} />
      </button>
      {props.onDownloadSubtitles ? (
        <button type="button" className="jl-vm-icon" aria-label="Download subtitles" data-tip="Download subtitles" onClick={props.onDownloadSubtitles}>
          <Download aria-hidden size={15} />
        </button>
      ) : null}
    </>
  );
}
