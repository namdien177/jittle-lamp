import {
  filterSectionTimeline,
  formatRowTime,
  groupActionRows,
  type ActionMergeGroup,
  type NetworkSubtype,
  type StepAnnotation,
  type TimelineItem
} from "@jittle-lamp/shared";
import { filterTimelineByStep, keepProblemsWithCause, timelineSeverity } from "@jittle-lamp/viewer-core";
import type { ViewerModalRow, ViewerTab } from "@jittle-lamp/viewer-react";

// From a recording's timeline to the rows the viewer's open tab lists.

export type StreamItem = TimelineItem & { mergedRangeText?: string };

export type StreamFilter = {
  tab: ViewerTab;
  query: string;
  subtype: NetworkSubtype | "all";
  problemsOnly: boolean;
  stepId: string | null;
};

function matchesText(item: TimelineItem, query: string): boolean {
  return item.label.toLowerCase().includes(query);
}

/** Activity holds everything; the other tabs hold their own part of it. */
function itemsOfTab(timeline: readonly TimelineItem[], filter: StreamFilter): TimelineItem[] {
  const query = filter.query.trim().toLowerCase();
  if (filter.tab === "transcript") return timeline.filter((item) => item.section === "voice" && matchesText(item, query));
  if (filter.tab === "network") return filterSectionTimeline(timeline, "network", filter.subtype, filter.query);
  if (filter.tab === "console") return filterSectionTimeline(timeline, "console").filter((item) => matchesText(item, query));

  const items = timeline.filter((item) => item.kind !== "lifecycle");
  if (!query) return items;
  // Requests also match on their headers and bodies, as in the Requests tab.
  const requests = new Set(filterSectionTimeline(timeline, "network", "all", filter.query));
  return items.filter((item) => (item.section === "network" ? requests.has(item) : matchesText(item, query)));
}

function mergedItem(group: ActionMergeGroup, members: readonly TimelineItem[]): StreamItem | null {
  const first = members[0];
  if (!first) return null;
  const offsets = members.map((item) => item.offsetMs);
  const from = Math.min(...offsets);
  return { ...first, id: group.id, offsetMs: from, label: group.label, tags: group.tags, mergedRangeText: `${formatRowTime(from)}–${formatRowTime(Math.max(...offsets))}` };
}

/** Replaces merged actions with one row where the first of them happened. */
export function applyMergeGroups(items: readonly TimelineItem[], mergeGroups: readonly ActionMergeGroup[]): StreamItem[] {
  if (mergeGroups.length === 0) return [...items];
  const actions = items.filter((item) => item.section === "actions");
  const byId = new Map(actions.map((item) => [item.id, item]));
  const groups = new Map(mergeGroups.map((group) => [group.id, group]));
  const merged = groupActionRows(actions, mergeGroups).flatMap((row): StreamItem[] => {
    const group = groups.get(row.id);
    if (!group) {
      const item = byId.get(row.id);
      return item ? [item] : [];
    }
    const members = row.memberActionIds.flatMap((id) => byId.get(id) ?? []);
    const item = mergedItem(group, members);
    return item ? [item] : [];
  });
  return [...merged, ...items.filter((item) => item.section !== "actions")].sort((a, b) => a.offsetMs - b.offsetMs || a.seq - b.seq);
}

function toRow(item: StreamItem, selectedIds: ReadonlySet<string>): ViewerModalRow {
  const { payload } = item;
  const row: ViewerModalRow = {
    id: item.id,
    offsetMs: item.offsetMs,
    section: item.section,
    label: item.label,
    kind: item.kind,
    severity: timelineSeverity(item),
    selected: selectedIds.has(item.id),
    merged: item.mergedRangeText !== undefined,
    tags: item.tags ?? [],
    ...(item.mergedRangeText === undefined ? {} : { mergedRange: item.mergedRangeText })
  };
  if (payload.kind === "interaction") return { ...row, actionType: payload.type };
  if (payload.kind === "voice") return { ...row, durationMs: payload.durationMs };
  if (payload.kind !== "network") return row;
  return {
    ...row,
    statusCode: payload.status ?? null,
    subtype: item.subtype ?? null,
    method: payload.method,
    url: payload.url,
    durationMs: payload.durationMs ?? null
  };
}

export function buildViewerRows(input: {
  timeline: readonly TimelineItem[];
  filter: StreamFilter;
  mergeGroups: readonly ActionMergeGroup[];
  steps: readonly StepAnnotation[];
  selectedIds: ReadonlySet<string>;
}): ViewerModalRow[] {
  const { filter } = input;
  const found = itemsOfTab(input.timeline, filter);
  const inStep = filter.stepId === null ? found : filterTimelineByStep(found, input.steps, filter.stepId);
  const rows = applyMergeGroups(inStep, input.mergeGroups).map((item) => toRow(item, input.selectedIds));
  // Words are never a problem, so that filter is not offered on the transcript.
  if (!filter.problemsOnly || filter.tab === "transcript") return rows;
  if (filter.tab === "activity") return keepProblemsWithCause(rows);
  return rows.filter((row) => row.severity === "error" || row.severity === "warn");
}

/** The host most requests go to, so rows only name the others. */
export function findPrimaryHost(timeline: readonly TimelineItem[]): string {
  const counts = new Map<string, number>();
  for (const { payload } of timeline) {
    if (payload.kind !== "network" || !URL.canParse(payload.url)) continue;
    const { host } = new URL(payload.url);
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  const [busiest] = [...counts].sort((a, b) => b[1] - a[1]);
  return busiest?.[0] ?? "";
}

/** A link that opens the recording at a moment. */
export function linkAtTime(url: string, seconds: number | null): string {
  if (seconds === null) return url;
  const link = new URL(url);
  link.searchParams.set("t", String(Math.floor(seconds)));
  return link.toString();
}

/** The `t` of such a link, in seconds. */
export function readStartSeconds(search: URLSearchParams): number | null {
  const value = search.get("t");
  if (value === null || !/^\d+$/.test(value)) return null;
  return Number(value);
}
