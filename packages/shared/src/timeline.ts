import { stepTag, type ActionMergeGroup, type IntegrationEvent, type NetworkSubtype, type SessionArchive, type StepAnnotation, type TabContext } from "./session";

export type TimelineKind = "lifecycle" | "interaction" | "network" | "console" | "error" | "integration" | "voice";
export type TimelineSection = "actions" | "console" | "network" | "voice";

export type VoicePayload = { kind: "voice"; text: string; durationMs: number };

export type TimelineItem = {
  id: string;
  offsetMs: number;
  seq: number;
  at: string;
  kind: TimelineKind;
  section: TimelineSection;
  label: string;
  tab?: TabContext;
  tabLabel?: string;
  subtype?: NetworkSubtype;
  tags?: string[];
  payload:
    | SessionArchive["sections"]["actions"][number]["payload"]
    | SessionArchive["sections"]["console"][number]["payload"]
    | SessionArchive["sections"]["network"][number]["payload"]
    | VoicePayload;
};

export type VisibleActionRow = {
  id: string;
  memberActionIds: string[];
};

export function deriveAnchorMs(archive: SessionArchive): number {
  const timestamps = [archive.createdAt, ...archive.sections.actions.map((entry) => entry.at)];

  for (const action of archive.sections.actions) {
    if (action.payload.kind === "lifecycle" && action.payload.phase === "recording") {
      return new Date(action.at).getTime();
    }
  }

  let earliest = Infinity;
  for (const timestamp of timestamps) {
    const value = new Date(timestamp).getTime();
    if (value < earliest) earliest = value;
  }

  return earliest === Infinity ? 0 : earliest;
}

type Pause = { startMs: number; endMs: number };

/**
 * When the browser extension did not record, on the clock on the wall. Its video leaves these
 * stretches out. The test runner also writes "paused", for a person who takes over, but its video
 * goes on.
 */
function findPauses(archive: SessionArchive): Pause[] {
  if (archive.recorder.kind !== "browser-extension") return [];
  const pauses: Pause[] = [];
  let pausedAtMs: number | null = null;
  for (const { at, payload } of archive.sections.actions) {
    if (payload.kind !== "lifecycle") continue;
    if (payload.phase === "paused") {
      pausedAtMs ??= Date.parse(at);
      continue;
    }
    if (pausedAtMs !== null) pauses.push({ startMs: pausedAtMs, endMs: Date.parse(at) });
    pausedAtMs = null;
  }
  return pauses;
}

/** Turns a time on the wall into a place on the video, and back. */
function createVideoClock(archive: SessionArchive) {
  const anchorMs = deriveAnchorMs(archive);
  const pauses = findPauses(archive);
  return {
    offsetOf(at: string): number {
      const atMs = Date.parse(at);
      const pausedMs = pauses.reduce((sum, pause) => sum + Math.max(0, Math.min(atMs, pause.endMs) - pause.startMs), 0);
      return atMs - anchorMs - pausedMs;
    },
    timeAt(offsetMs: number): string {
      let atMs = anchorMs + offsetMs;
      for (const pause of pauses) if (pause.startMs < atMs) atMs += pause.endMs - pause.startMs;
      return new Date(atMs).toISOString();
    }
  };
}

export function buildTimeline(archive: SessionArchive): TimelineItem[] {
  const clock = createVideoClock(archive);
  const tabLabels = buildArchiveTabLabels(archive);
  const shouldShowTabLabels = tabLabels.size > 1;

  const items: TimelineItem[] = [
    ...archive.sections.actions.map((entry) => {
      const tabLabel = entry.tab ? tabLabels.get(tabKey(entry.tab)) : undefined;
      const label = buildActionLabel(entry.payload);

      return {
        id: entry.id,
        offsetMs: clock.offsetOf(entry.at),
        seq: entry.seq,
        at: entry.at,
        kind: entry.payload.kind,
        section: "actions" as const,
        label: prefixTabLabel(label, tabLabel, shouldShowTabLabels && entry.payload.kind !== "lifecycle"),
        ...(entry.tab ? { tab: entry.tab } : {}),
        ...(tabLabel ? { tabLabel } : {}),
        tags: entry.tags,
        payload: entry.payload
      };
    }),
    ...archive.sections.console.map((entry) => {
      const tabLabel = entry.tab ? tabLabels.get(tabKey(entry.tab)) : undefined;

      return {
        id: entry.id,
        offsetMs: clock.offsetOf(entry.at),
        seq: entry.seq,
        at: entry.at,
        kind: "console" as const,
        section: "console" as const,
        label: prefixTabLabel(entry.payload.message, tabLabel, shouldShowTabLabels),
        ...(entry.tab ? { tab: entry.tab } : {}),
        ...(tabLabel ? { tabLabel } : {}),
        ...(entry.tags ? { tags: entry.tags } : {}),
        payload: entry.payload
      };
    }),
    ...archive.sections.network.map((entry) => {
      const tabLabel = entry.tab ? tabLabels.get(tabKey(entry.tab)) : undefined;

      return {
        id: entry.id,
        offsetMs: clock.offsetOf(entry.at),
        seq: entry.seq,
        at: entry.at,
        kind: "network" as const,
        section: "network" as const,
        label: prefixTabLabel(`${entry.payload.method} ${entry.payload.url}`, tabLabel, shouldShowTabLabels),
        ...(entry.tab ? { tab: entry.tab } : {}),
        ...(tabLabel ? { tabLabel } : {}),
        ...(entry.tags ? { tags: entry.tags } : {}),
        subtype: entry.subtype,
        payload: entry.payload
      };
    }),
    ...(archive.voice?.lines ?? []).map((line) => ({
      id: line.id,
      offsetMs: line.startMs,
      // People say what they are about to do, so words come before an event of the same moment.
      seq: -1,
      at: clock.timeAt(line.startMs),
      kind: "voice" as const,
      section: "voice" as const,
      label: line.text,
      payload: { kind: "voice" as const, text: line.text, durationMs: line.endMs - line.startMs }
    }))
  ];

  items.sort((a, b) => a.offsetMs - b.offsetMs || a.seq - b.seq);
  return items;
}

function buildArchiveTabLabels(archive: SessionArchive): Map<string, string> {
  const tabs = [
    ...archive.sections.actions.flatMap((entry) => (entry.tab ? [entry.tab] : [])),
    ...archive.sections.console.flatMap((entry) => (entry.tab ? [entry.tab] : [])),
    ...archive.sections.network.flatMap((entry) => (entry.tab ? [entry.tab] : []))
  ];
  const byKey = new Map<string, TabContext>();

  for (const tab of tabs) {
    const key = tabKey(tab);
    if (!byKey.has(key)) {
      byKey.set(key, tab);
    }
  }

  const titleCounts = new Map<string, number>();
  for (const tab of byKey.values()) {
    const title = normalizedTabTitle(tab);
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }

  const titleIndexes = new Map<string, number>();
  const labels = new Map<string, string>();

  for (const [key, tab] of byKey) {
    const title = normalizedTabTitle(tab);
    const count = titleCounts.get(title) ?? 0;

    if (count > 1) {
      const index = (titleIndexes.get(title) ?? 0) + 1;
      titleIndexes.set(title, index);
      labels.set(key, `${title} ${index}`);
    } else {
      labels.set(key, title);
    }
  }

  return labels;
}

function tabKey(tab: TabContext): string {
  return String(tab.id);
}

function normalizedTabTitle(tab: TabContext): string {
  const title = tab.title?.trim();
  if (title) return title;
  if (tab.url) {
    try {
      return new URL(tab.url).hostname || `Tab ${tab.id}`;
    } catch {
      return tab.url;
    }
  }
  return `Tab ${tab.id}`;
}

function prefixTabLabel(label: string, tabLabel: string | undefined, enabled: boolean): string {
  return enabled && tabLabel ? `[${tabLabel}] ${label}` : label;
}

export function buildSectionTimeline(
  archive: SessionArchive,
  section: TimelineSection,
  subtypeFilter: NetworkSubtype | "all" = "all",
  networkSearchQuery = ""
): TimelineItem[] {
  return filterSectionTimeline(buildTimeline(archive), section, subtypeFilter, networkSearchQuery);
}

export function filterSectionTimeline(
  timeline: readonly TimelineItem[],
  section: TimelineSection,
  subtypeFilter: NetworkSubtype | "all" = "all",
  networkSearchQuery = ""
): TimelineItem[] {
  const query = networkSearchQuery.trim();

  const items: TimelineItem[] = [];
  for (const item of timeline) {
    if (item.section !== section || item.kind === "lifecycle") continue;
    if (section === "network" && subtypeFilter !== "all" && item.subtype !== subtypeFilter) continue;
    if (section === "network" && query && !matchesNetworkSearch(item, query)) continue;
    items.push(item);
  }
  return items;
}

const hasStepTag = (item: TimelineItem): boolean => (item.tags ?? []).some((tag) => tag.startsWith("step:"));

// Entries tagged `step:<id>` belong to the step. Entries that carry no step tag at all (for example
// network traffic captured without a step scope) belong to it when they fall inside its time window.
export function filterTimelineByStep(
  items: ReadonlyArray<TimelineItem>,
  steps: ReadonlyArray<StepAnnotation>,
  stepId: string
): TimelineItem[] {
  // A macro step owns the entries of the steps it expanded into.
  const owned = new Set([stepId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const candidate of steps) {
      if (candidate.parentStepId !== null && owned.has(candidate.parentStepId) && !owned.has(candidate.stepId)) {
        owned.add(candidate.stepId);
        grew = true;
      }
    }
  }
  const tags = new Set([...owned].map(stepTag));
  const step = steps.find((candidate) => candidate.stepId === stepId);
  const startMs = step ? Date.parse(step.startedAt) : Number.NaN;
  const endMs = step?.endedAt ? Date.parse(step.endedAt) : Number.POSITIVE_INFINITY;

  return items.filter((item) => {
    if (item.tags?.some((itemTag) => tags.has(itemTag))) return true;
    if (hasStepTag(item) || Number.isNaN(startMs)) return false;
    const at = Date.parse(item.at);
    return at >= startMs && at <= endMs;
  });
}

export function findActiveIndex(items: ReadonlyArray<Pick<TimelineItem, "offsetMs">>, currentTimeMs: number): number {
  // The timeline is sorted. Find the first item after the playhead, including all ties.
  let start = 0;
  let end = items.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (items[middle]!.offsetMs <= currentTimeMs) {
      start = middle + 1;
      continue;
    }
    end = middle;
  }
  return start - 1;
}

export function formatOffset(offsetMs: number): string {
  const prefix = offsetMs < 0 ? "-" : "";
  const abs = Math.abs(offsetMs);
  const totalSeconds = Math.floor(abs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${prefix}${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function buildVisibleActionRows(
  archive: SessionArchive,
  mergeGroups: ReadonlyArray<ActionMergeGroup>
): VisibleActionRow[] {
  return groupActionRows(buildSectionTimeline(archive, "actions"), mergeGroups);
}

export function groupActionRows(
  actionItems: readonly TimelineItem[],
  mergeGroups: ReadonlyArray<ActionMergeGroup>
): VisibleActionRow[] {
  const rows: VisibleActionRow[] = [];
  const seenGroupIds = new Set<string>();
  const groupByMember = new Map<string, ActionMergeGroup>();
  for (const group of mergeGroups) {
    for (const memberId of group.memberIds) {
      if (!groupByMember.has(memberId)) groupByMember.set(memberId, group);
    }
  }

  for (const item of actionItems) {
    const group = groupByMember.get(item.id);
    if (group) {
      if (seenGroupIds.has(group.id)) {
        continue;
      }
      seenGroupIds.add(group.id);
      rows.push({
        id: group.id,
        memberActionIds: [...group.memberIds]
      });
      continue;
    }

    rows.push({
      id: item.id,
      memberActionIds: [item.id]
    });
  }

  return rows;
}

export function buildVisibleActionRangeSelection(
  archive: SessionArchive,
  mergeGroups: ReadonlyArray<ActionMergeGroup>,
  anchorId: string,
  targetId: string
): string[] {
  return selectRowRange(buildVisibleActionRows(archive, mergeGroups), anchorId, targetId);
}

export function selectRowRange(visibleRows: readonly { id: string }[], anchorId: string, targetId: string): string[] {
  const visibleIds = visibleRows.map((row) => row.id);
  const anchorIdx = visibleIds.indexOf(anchorId);
  const targetIdx = visibleIds.indexOf(targetId);

  if (anchorIdx === -1 || targetIdx === -1) {
    return [];
  }

  const lo = Math.min(anchorIdx, targetIdx);
  const hi = Math.max(anchorIdx, targetIdx);
  return visibleIds.slice(lo, hi + 1);
}

export function getContiguousMergeableActionIds(
  archive: SessionArchive,
  mergeGroups: ReadonlyArray<ActionMergeGroup>,
  selectedIds: Iterable<string>
): string[] {
  const visibleRows = buildVisibleActionRows(archive, mergeGroups);
  const selected = new Set(selectedIds);
  const selectedRows = visibleRows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => selected.has(row.id));

  if (selectedRows.length !== selected.size) {
    return [];
  }

  if (selectedRows.length < 2) {
    return [];
  }

  if (selectedRows.some(({ row }) => row.memberActionIds.length !== 1)) {
    return [];
  }

  const firstIndex = selectedRows[0]?.index ?? -1;
  const lastIndex = selectedRows.at(-1)?.index ?? -1;

  if (firstIndex === -1 || lastIndex === -1) {
    return [];
  }

  if (lastIndex - firstIndex + 1 !== selectedRows.length) {
    return [];
  }

  return selectedRows.map(({ row }) => row.memberActionIds[0]!).filter(Boolean);
}

function buildActionLabel(
  payload:
    | SessionArchive["sections"]["actions"][number]["payload"]
): string {
  switch (payload.kind) {
    case "lifecycle":
      return `${payload.phase}: ${payload.detail}`;
    case "interaction":
      return buildInteractionLabel(payload);
    case "error":
      return payload.message;
    case "integration":
      return formatIntegrationLabel(payload);
  }
}

// Viewer rows carry a label only, so an integration entry's row text encodes what the Actions tab
// shows: a header line, the statement, then the sample rows as JSON. `parseIntegrationLabel`
// reads it back; both live here so the format has one owner.
export function formatIntegrationLabel(payload: IntegrationEvent): string {
  const rows = payload.rowCount === 1 ? "1 row" : `${payload.rowCount} rows`;
  return [`${payload.integration.toUpperCase()} ${payload.profile} · ${rows} · ${Math.round(payload.durationMs)}ms`, payload.statement, JSON.stringify(payload.sample)].join("\n");
}

export function parseIntegrationLabel(label: string): { header: string; statement: string; sample: Array<Record<string, unknown>> } | null {
  const lines = label.split("\n");
  if (lines.length < 3) return null;
  const header = lines[0] ?? "";
  const sampleText = lines[lines.length - 1] ?? "[]";
  let sample: Array<Record<string, unknown>> = [];
  try {
    const parsed: unknown = JSON.parse(sampleText);
    if (Array.isArray(parsed)) sample = parsed.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null);
  } catch {
    return null;
  }
  return { header, statement: lines.slice(1, -1).join("\n"), sample };
}

function buildInteractionLabel(payload: SessionArchive["sections"]["actions"][number]["payload"]): string {
  if (payload.kind !== "interaction") {
    return "";
  }

  const targetText = payload.target?.textPreview ?? payload.valuePreview;
  const targetType = describeInteractionTarget(payload);
  const selector = payload.selector ?? payload.target?.selector;

  switch (payload.type) {
    case "click":
      if (targetText) {
        return `Click "${truncateLabelText(targetText)}" ${targetType}`;
      }
      return selector ? `click ${selector}` : "click";

    case "input":
      if (targetText) {
        return `Input "${truncateLabelText(targetText)}" ${targetType}`;
      }
      return selector ? `input ${selector}` : "input";

    case "submit":
      if (targetText) {
        return `Submit "${truncateLabelText(targetText)}" ${targetType}`;
      }
      return selector ? `submit ${selector}` : "submit";

    case "keyboard":
      if (targetText) {
        return `Key ${payload.key} in "${truncateLabelText(targetText)}" ${targetType}`;
      }
      return selector ? `keyboard ${selector}` : "keyboard";

    case "selection":
      return `Highlight "${truncateLabelText(payload.selectedText)}"`;

    case "navigation":
      return payload.title ? `Navigate to "${truncateLabelText(payload.title)}"` : `navigation ${payload.url}`;
  }
}

function describeInteractionTarget(payload: Extract<SessionArchive["sections"]["actions"][number]["payload"], { kind: "interaction" }>): string {
  const target = payload.target;
  const tagName = target?.tagName?.toLowerCase();
  const role = target?.role?.toLowerCase() ?? undefined;
  const inputType = target?.inputType?.toLowerCase();

  if (tagName === "button" || role === "button" || inputType === "button" || inputType === "submit") {
    return "button";
  }

  if (tagName === "a" || role === "link" || target?.href) {
    return "link";
  }

  if (tagName === "input" || tagName === "textarea" || tagName === "select") {
    return "field";
  }

  if (role) {
    return role;
  }

  return tagName ?? "element";
}

function truncateLabelText(value: string): string {
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized.length > 64 ? `${normalized.slice(0, 61)}...` : normalized;
}

// Base64 bodies are binary; matching against their encoding only costs time.
function searchableBodyText(body: { encoding?: "utf8" | "base64" | undefined; value?: string | undefined } | undefined): string {
  return body?.encoding === "base64" ? "" : (body?.value ?? "");
}

/** Everything searchable about a request: its line, headers and text bodies. */
export function requestSearchText(payload: Extract<TimelineItem["payload"], { kind: "network" }>): string {
  return [
    payload.method,
    payload.url,
    payload.statusText ?? "",
    payload.failureText ?? "",
    ...payload.request.headers.flatMap((header) => [header.name, header.value]),
    ...(payload.response?.headers ?? []).flatMap((header) => [header.name, header.value]),
    searchableBodyText(payload.request.body),
    searchableBodyText(payload.response?.body)
  ].join("\n");
}

function matchesNetworkSearch(item: TimelineItem, query: string): boolean {
  if (item.payload.kind !== "network") {
    return false;
  }

  const haystack = requestSearchText(item.payload);

  const regexMatch = query.trim().match(/^\/(.*)\/([dgimsuvy]*)$/);
  if (regexMatch) {
    try {
      return new RegExp(regexMatch[1] ?? "", regexMatch[2] ?? "").test(haystack);
    } catch {
      return false;
    }
  }

  return haystack.toLowerCase().includes(query.trim().toLowerCase());
}
