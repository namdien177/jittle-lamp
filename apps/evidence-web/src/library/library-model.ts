import type { ApiEvidenceSummary } from "../api";

// What the recordings list shows, worked out without React.

export const libraryPageSize = 50;

const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;

/** What to ask the server for: the words as typed, or the recording's id out of a pasted link. */
export function searchTermFrom(text: string): string {
  const trimmed = text.trim();
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;
  return UUID.exec(trimmed)?.[0].toLowerCase() ?? trimmed;
}

export function readList(params: URLSearchParams, key: string): string[] {
  return (params.get(key) ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function readPage(params: URLSearchParams): number {
  return Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
}

export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

/** The ids from the last one ticked to this one, both included. */
export function idsBetween(ids: readonly string[], anchorId: string | null, id: string): string[] {
  const from = anchorId === null ? -1 : ids.indexOf(anchorId);
  const to = ids.indexOf(id);
  if (from === -1 || to === -1) return [id];
  return ids.slice(Math.min(from, to), Math.max(from, to) + 1);
}

function startOfDay(ms: number): number {
  return new Date(ms).setHours(0, 0, 0, 0);
}

const DAY_MS = 86_400_000;

/** "Today", "Yesterday", then the date; the year only when it is another one. */
export function dayLabel(ms: number, now: number): string {
  // Rounded, because a day with a clock change is an hour longer or shorter.
  const daysAgo = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  const isThisYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(isThisYear ? {} : { year: "numeric" })
  }).format(ms);
}

export type RecordingDay = { key: string; label: string; recordings: ApiEvidenceSummary[] };

/** Newest first, as the server sends them, split by the day they were recorded. */
export function groupByDay(recordings: readonly ApiEvidenceSummary[], now: number): RecordingDay[] {
  const days: RecordingDay[] = [];
  for (const recording of recordings) {
    const key = String(startOfDay(recording.createdAt));
    const day = days.at(-1);
    if (day?.key === key) {
      day.recordings.push(recording);
      continue;
    }
    days.push({ key, label: dayLabel(recording.createdAt, now), recordings: [recording] });
  }
  return days;
}

export function formatTimeOfDay(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function countOf(value: number, noun: string): string {
  return `${value.toLocaleString()} ${noun}${value === 1 ? "" : "s"}`;
}

/** Only what the recording has; a video without a log says so. */
export function describeContents(recording: Pick<ApiEvidenceSummary, "actionCount" | "requestCount">): string {
  const parts: string[] = [];
  if (recording.actionCount !== null) parts.push(countOf(recording.actionCount, "action"));
  if (recording.requestCount !== null) parts.push(countOf(recording.requestCount, "request"));
  return parts.length > 0 ? parts.join(", ") : "Video only";
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / libraryPageSize));
}

/** "51 to 100 of 21,304" */
export function describePage(page: number, shown: number, total: number): string {
  if (shown === 0) return countOf(total, "recording");
  const first = (page - 1) * libraryPageSize + 1;
  return `${first.toLocaleString()} to ${(first + shown - 1).toLocaleString()} of ${total.toLocaleString()}`;
}

export type NamedOption = { id: string; name: string };

/** The people or tags a search may have meant: the server's search does not look at names. */
export function suggestOptions<Option extends NamedOption>(options: readonly Option[], query: string, selectedIds: readonly string[]): Option[] {
  const words = query.trim().toLowerCase();
  if (words.length < 2) return [];
  return options.filter((option) => !selectedIds.includes(option.id) && option.name.toLowerCase().includes(words)).slice(0, 3);
}

/** The button of a filter names what it is set to. */
export function describeFilter(label: string, noun: [one: string, many: string], selected: readonly NamedOption[], selectedCount: number): string {
  if (selectedCount === 0) return label;
  const [only] = selected;
  if (selectedCount === 1 && only) return only.name;
  return `${selectedCount} ${selectedCount === 1 ? noun[0] : noun[1]}`;
}

/** The recordings either side of one in the list it was opened from. */
export function findNeighbours(ids: readonly string[], id: string): { position: number; previousId: string | null; nextId: string | null } | null {
  const index = ids.indexOf(id);
  if (index === -1) return null;
  return { position: index + 1, previousId: ids[index - 1] ?? null, nextId: ids[index + 1] ?? null };
}

/** What the library leaves in the history entry of a recording it opens. */
export type LibraryLinkState = { fromLibrary: true; recordingIds: string[] };

export function readLibraryState(state: unknown): LibraryLinkState | null {
  if (typeof state !== "object" || state === null || !("fromLibrary" in state) || !("recordingIds" in state)) return null;
  const { recordingIds } = state;
  if (!Array.isArray(recordingIds)) return null;
  return { fromLibrary: true, recordingIds: recordingIds.filter((id): id is string => typeof id === "string") };
}
