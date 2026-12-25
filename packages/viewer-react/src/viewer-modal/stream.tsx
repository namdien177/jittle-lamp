import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";
import { buildActivityRows, type ActivityRow } from "@jittle-lamp/viewer-core";

import { FollowButton } from "./follow-button";
import { getRowWindow, rowOffsets } from "./row-window";
import { useShortcuts } from "./shortcuts";
import { QuietRow, SaidRow, StreamRow } from "./stream-row";
import type { ViewerModalProps, ViewerModalRow } from "./types";

// The list in the Activity, Requests and Console tabs. Long recordings render only the rows near
// the viewport.

type DisplayRow = ActivityRow<ViewerModalRow>;

const VIRTUAL_FROM = 100;
const NO_GROUPS: ReadonlySet<string> = new Set();

function useDisplayRows(props: ViewerModalProps, expandedGroups: ReadonlySet<string>): DisplayRow[] {
  const { activeTab, rows, searchQuery, problemsOnly } = props;
  const filtering = searchQuery.trim().length > 0 || problemsOnly;
  return useMemo(() => {
    // Searching or filtering shows the matches themselves, never a fold that hides them.
    if (activeTab === "activity" && !filtering) return buildActivityRows(rows, expandedGroups);
    return rows.map((item): DisplayRow => {
      if (item.section === "voice") return { type: "voice", id: item.id, item };
      const isAction = activeTab === "activity" && item.section === "actions" && item.kind !== "error";
      if (isAction) return { type: "action", id: item.id, item, quiet: null };
      return { type: "event", id: item.id, item };
    });
  }, [activeTab, rows, filtering, expandedGroups]);
}

/** Where each item shows up; items inside a fold point at the fold. */
function indexItems(rows: readonly DisplayRow[]): Map<string, number> {
  const indexes = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (row.type !== "quiet") indexes.set(row.item.id, index);
    if (row.type === "event" || row.type === "voice" || !row.quiet || row.quiet.expanded) continue;
    for (const itemId of row.quiet.itemIds) indexes.set(itemId, index);
  }
  return indexes;
}

/** Words said between an action and what it caused do not break the thread between the two. */
function isOnThread(rows: readonly DisplayRow[], index: number): boolean {
  if (index === 0) return false;
  let next = index + 1;
  while (rows[next]?.type === "voice") next += 1;
  return rows[next]?.type === "event";
}

const EMPTY_TEXT: Record<"activity" | "network" | "console", string> = {
  activity: "Nothing was captured in this recording.",
  network: "No requests were captured.",
  console: "Nothing was logged to the console."
};

function emptyText(props: ViewerModalProps): string {
  const filtered = props.searchQuery.trim() || props.problemsOnly || props.activeStepId || (props.activeTab === "network" && props.subtypeFilter !== "all");
  if (props.problemsOnly && !props.searchQuery.trim()) return "Nothing went wrong here.";
  if (filtered) return "Nothing matches.";
  return EMPTY_TEXT[props.activeTab as keyof typeof EMPTY_TEXT];
}

export function Stream(props: ViewerModalProps & { shortcutsEnabled: boolean }): React.JSX.Element {
  const localRef = useRef<HTMLDivElement | null>(null);
  const listRef = props.timelineRef ?? localRef;
  const { activeTab, onItemMove, onUserScroll } = props;
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(NO_GROUPS);
  const rows = useDisplayRows(props, expandedGroups);
  const indexByItem = useMemo(() => indexItems(rows), [rows]);

  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const [heights, setHeights] = useState(new Map<string, number>());
  const offsets = useMemo(() => rowOffsets(rows, heights), [rows, heights]);
  const virtual = rows.length > VIRTUAL_FROM;
  let rowWindow = { start: 0, end: rows.length, before: 0, after: 0 };
  if (virtual) rowWindow = getRowWindow(offsets, viewport.top, viewport.height);

  const openId = props.openItem?.id ?? null;
  const activeIndex = props.activeItemId === null ? -1 : indexByItem.get(props.activeItemId) ?? -1;
  const openIndex = openId === null ? -1 : indexByItem.get(openId) ?? -1;

  useLayoutEffect(() => {
    const list = listRef.current;
    // Integration rows change height as samples open or statements wrap, spoken ones as words wrap.
    if (!list || activeTab !== "activity") return;
    const observer = new ResizeObserver((entries) => {
      setHeights((previous) => {
        const next = new Map(previous);
        for (const entry of entries) {
          const id = entry.target.getAttribute("data-group-id");
          if (id && entry.contentRect.height > 0) next.set(id, entry.contentRect.height);
        }
        return next;
      });
    });
    for (const group of list.querySelectorAll("[data-group-id]")) observer.observe(group);
    return () => observer.disconnect();
  }, [activeTab, rows, rowWindow.start, rowWindow.end, listRef]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = (): void => setViewport({ top: list.scrollTop, height: list.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, [activeTab, listRef]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = 0;
    setViewport({ top: 0, height: list.clientHeight });
  }, [activeTab, props.searchQuery, props.subtypeFilter, props.problemsOnly, props.activeStepId, listRef]);

  const reveal = useCallback(
    (index: number): void => {
      const list = listRef.current;
      if (!list || index < 0) return;
      const top = offsets[index]!;
      if (top >= list.scrollTop && offsets[index + 1]! <= list.scrollTop + list.clientHeight) return;
      list.scrollTop = Math.max(0, top - list.clientHeight / 3);
      setViewport({ top: list.scrollTop, height: list.clientHeight });
    },
    [listRef, offsets]
  );

  // Keep the row being played, or the one just opened, on screen.
  useLayoutEffect(() => {
    if (props.autoFollow) reveal(activeIndex);
  }, [activeIndex, props.autoFollow, reveal]);
  useLayoutEffect(() => {
    if (openIndex >= 0) reveal(openIndex);
    // Only when another item opens, not when the list around it changes.
  }, [openId]);

  const toggleGroup = useCallback((groupId: string): void => {
    onUserScroll?.();
    setExpandedGroups((previous) => {
      const next = new Set(previous);
      if (!next.delete(groupId)) next.add(groupId);
      return next;
    });
  }, [onUserScroll]);

  const move = (direction: -1 | 1): void => {
    const list = listRef.current;
    const focused = document.activeElement instanceof HTMLElement && list?.contains(document.activeElement) ? document.activeElement.dataset.itemId : undefined;
    const from = (focused === undefined ? undefined : indexByItem.get(focused)) ?? (openIndex >= 0 ? openIndex : activeIndex);
    let next = from + direction;
    // Open details move from one item with details to the next; words have none.
    while (rows[next]?.type === "quiet" || (openIndex >= 0 && rows[next]?.type === "voice")) next += direction;
    const target = rows[next];
    if (!target || target.type === "quiet") return;
    reveal(next);
    onItemMove(target.item);
    if (focused === undefined) return;
    requestAnimationFrame(() => {
      const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-item-id]") ?? []);
      buttons.find((button) => button.dataset.itemId === target.item.id)?.focus({ preventScroll: true });
    });
  };
  useShortcuts({ ArrowDown: () => move(1), ArrowUp: () => move(-1) }, props.shortcutsEnabled);

  const shown = rows.slice(rowWindow.start, rowWindow.end);
  const tabbableId = tabbableRow(shown, props.activeItemId);

  return (
    <div className="jl-vm-stream">
      <div
        className="jl-vm-list"
        data-voice={props.voice ? "true" : undefined}
        ref={listRef}
        aria-label="Recorded events"
        role="group"
        onScroll={(event) => {
          if (virtual) setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });
        }}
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
          // A press on the list itself (not on a row) is a scrollbar drag.
          if (event.target === event.currentTarget) onUserScroll?.();
        }}
      >
        <div style={{ height: rowWindow.before }} aria-hidden />
        {rows.length === 0 ? <p className="jl-vm-empty">{emptyText(props)}</p> : null}
        {shown.map((row, index) => {
          const isActive = rowWindow.start + index === activeIndex;
          if (row.type === "quiet") return <QuietRow key={row.id} quiet={row.quiet} active={isActive} onToggle={toggleGroup} />;
          if (row.type === "voice") {
            return (
              <SaidRow
                key={row.id}
                row={row.item}
                language={props.voice?.language ?? null}
                nested={isOnThread(rows, rowWindow.start + index)}
                active={isActive}
                tabbable={row.id === tabbableId}
                onItemClick={props.onItemClick}
              />
            );
          }
          return (
            <StreamRow
              key={row.id}
              row={row.item}
              nested={activeTab === "activity" && row.type === "event"}
              active={isActive}
              open={row.id === openId}
              tabbable={row.id === tabbableId}
              primaryHost={props.primaryHost}
              quiet={row.type === "action" ? row.quiet : null}
              onToggleQuiet={toggleGroup}
              onItemClick={props.onItemClick}
              onItemContextMenu={props.onItemContextMenu}
            />
          );
        })}
        <div style={{ height: rowWindow.after }} aria-hidden />
      </div>
      {props.autoFollow || rows.length === 0 ? null : (
        <FollowButton onFollow={props.onAutoFollowToggle} />
      )}
    </div>
  );
}

// One row takes part in Tab order; the arrow keys move between rows from there.
function tabbableRow(shown: readonly DisplayRow[], activeItemId: string | null): string | null {
  const isActiveShown = shown.some((row) => row.type !== "quiet" && row.id === activeItemId);
  if (isActiveShown) return activeItemId;
  return shown.find((row) => row.type !== "quiet")?.id ?? null;
}
