import type { ActionMergeGroup, IntegrationEvent, NetworkSubtype, SessionArchive, TabContext } from "./session";

export type TimelineKind = "lifecycle" | "interaction" | "network" | "console" | "error" | "integration";
export type TimelineSection = "actions" | "console" | "network";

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
    | SessionArchive["sections"]["network"][number]["payload"];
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

export function buildTimeline(archive: SessionArchive): TimelineItem[] {
  const anchorMs = deriveAnchorMs(archive);
  const tabLabels = buildArchiveTabLabels(archive);
  const shouldShowTabLabels = tabLabels.size > 1;

  const items: TimelineItem[] = [
    ...archive.sections.actions.map((entry) => {
      const tabLabel = entry.tab ? tabLabels.get(tabKey(entry.tab)) : undefined;
      const label = buildActionLabel(entry.payload);

      return {
        id: entry.id,
        offsetMs: new Date(entry.at).getTime() - anchorMs,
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
        offsetMs: new Date(entry.at).getTime() - anchorMs,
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
        offsetMs: new Date(entry.at).getTime() - anchorMs,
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
    })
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

function matchesNetworkSearch(item: TimelineItem, query: string): boolean {
  if (item.payload.kind !== "network") {
    return false;
  }

  const haystack = [
    item.payload.method,
    item.payload.url,
    item.payload.statusText ?? "",
    item.payload.failureText ?? "",
    ...item.payload.request.headers.flatMap((header) => [header.name, header.value]),
    ...(item.payload.response?.headers ?? []).flatMap((header) => [header.name, header.value]),
    searchableBodyText(item.payload.request.body),
    searchableBodyText(item.payload.response?.body)
  ].join("\n");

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
