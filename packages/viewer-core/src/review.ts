import type { TimelineItem, TimelineSection } from "@jittle-lamp/shared";

import { timelineSeverity, type TimelineLaneSeverity } from "./severity";

// What a reviewer needs beyond the raw timeline: which moments went wrong, which action each
// request and log line followed, and the steps that lead to a failure.

export type ReviewProblem = {
  id: string;
  offsetMs: number;
  severity: "error" | "warn";
  source: "request" | "page" | "console" | "recording";
  title: string;
  // What the user did just before it, in the timeline's own words.
  cause: string | null;
};

/** The path and query of a request, and its host when that is worth showing. */
export function splitRequestUrl(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.host, path: `${parsed.pathname}${parsed.search}` };
  } catch {
    return { host: "", path: url };
  }
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

function problemOf(item: TimelineItem, cause: string | null): ReviewProblem | null {
  const severity = timelineSeverity(item);
  if (severity !== "error" && severity !== "warn") return null;
  // A request from before the recording started cannot be shown on the video.
  if (item.offsetMs < 0) return null;
  const base = { id: item.id, offsetMs: item.offsetMs, severity, cause };
  const { payload } = item;
  if (payload.kind === "network") {
    const request = `${payload.method} ${splitRequestUrl(payload.url).path}`;
    if (payload.failureText) return { ...base, source: "request", title: `${request} failed: ${payload.failureText}` };
    return { ...base, source: "request", title: `${request} returned ${payload.status}` };
  }
  if (payload.kind === "error") return { ...base, source: "page", title: firstLine(payload.message) };
  if (payload.kind === "lifecycle") return { ...base, source: "recording", title: payload.detail };
  // Console warnings are common and rarely the reason someone recorded a session.
  if (payload.kind === "console" && severity === "error") return { ...base, source: "console", title: firstLine(payload.message) };
  return null;
}

/** Everything that went wrong, in time order: failed requests, page errors and console errors. */
export function deriveProblems(timeline: readonly TimelineItem[]): ReviewProblem[] {
  const problems: ReviewProblem[] = [];
  let cause: string | null = null;
  for (const item of timeline) {
    if (item.kind === "interaction") cause = item.label;
    const problem = problemOf(item, cause);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** The problems to step through. 4xx answers only count when nothing worse happened. */
export function problemsToVisit(problems: readonly ReviewProblem[]): ReviewProblem[] {
  const errors = problems.filter((problem) => problem.severity === "error");
  if (errors.length > 0) return errors;
  return [...problems];
}

/** Index of the last problem at or before the playhead, or -1 when none has happened yet. */
export function problemIndexAt(problems: readonly ReviewProblem[], currentMs: number): number {
  let index = -1;
  for (const [position, problem] of problems.entries()) {
    if (problem.offsetMs > currentMs + 50) break;
    index = position;
  }
  return index;
}

export type ActivitySource = {
  id: string;
  offsetMs: number;
  section: TimelineSection;
  // Uncaught page errors are stored with the actions but are not something the user did.
  kind: string;
  severity: TimelineLaneSeverity;
};

/** Requests and logs that went fine after an action, folded until someone wants them. */
export type QuietGroup = { id: string; offsetMs: number; requests: number; logs: number; itemIds: readonly string[]; expanded: boolean };

export type ActivityRow<Item extends ActivitySource = ActivitySource> =
  | { type: "action"; id: string; item: Item; quiet: QuietGroup | null }
  | { type: "event"; id: string; item: Item }
  // What happened before the first action, usually the page loading.
  | { type: "quiet"; id: string; quiet: QuietGroup };

function isUserAction(item: ActivitySource): boolean {
  return item.section === "actions" && item.kind !== "error";
}

function isLoud(item: ActivitySource): boolean {
  return item.severity === "error" || item.severity === "warn";
}

function foldQuiet(id: string, followers: readonly ActivitySource[], expandedGroups: ReadonlySet<string>): QuietGroup | null {
  const quiet = followers.filter((item) => !isLoud(item));
  const [first] = quiet;
  if (!first) return null;
  const requests = quiet.filter((item) => item.section === "network").length;
  return { id, offsetMs: first.offsetMs, requests, logs: quiet.length - requests, itemIds: quiet.map((item) => item.id), expanded: expandedGroups.has(id) };
}

/**
 * Actions with what followed each of them. Requests and logs that went fine are counted on the
 * action until its group is expanded; anything that failed is always its own row.
 */
export function buildActivityRows<Item extends ActivitySource>(items: readonly Item[], expandedGroups: ReadonlySet<string>): ActivityRow<Item>[] {
  const rows: ActivityRow<Item>[] = [];
  let action: Item | null = null;
  let followers: Item[] = [];

  const flush = (): void => {
    const quiet = foldQuiet(action?.id ?? "start", followers, expandedGroups);
    if (action) rows.push({ type: "action", id: action.id, item: action, quiet });
    else if (quiet) rows.push({ type: "quiet", id: "quiet:start", quiet });
    for (const item of followers) {
      if (quiet?.expanded || isLoud(item)) rows.push({ type: "event", id: item.id, item });
    }
  };

  for (const item of items) {
    if (!isUserAction(item)) {
      followers.push(item);
      continue;
    }
    flush();
    action = item;
    followers = [];
  }
  flush();
  return rows;
}

/** Only what went wrong, each with the action it followed. */
export function keepProblemsWithCause<Item extends ActivitySource>(items: readonly Item[]): Item[] {
  const kept: Item[] = [];
  let cause: Item | null = null;
  for (const item of items) {
    if (isUserAction(item)) {
      cause = item;
      continue;
    }
    if (!isLoud(item)) continue;
    if (cause) kept.push(cause);
    cause = null;
    kept.push(item);
  }
  return kept;
}

function describeStep(item: TimelineItem): string {
  const { payload } = item;
  if (payload.kind === "interaction" && payload.type === "navigation") return `Open ${payload.url}`;
  return item.label;
}

// Focusing a field and then typing in it is one step to a person.
function isFocusBeforeTyping(item: TimelineItem, next: TimelineItem | undefined): boolean {
  if (item.payload.kind !== "interaction" || next?.payload.kind !== "interaction") return false;
  if (item.payload.type !== "click" || next.payload.type !== "input") return false;
  const selector = item.payload.selector ?? item.payload.target?.selector;
  return selector !== undefined && selector === (next.payload.selector ?? next.payload.target?.selector);
}

/** Plain-text steps to paste into a ticket: what the user did up to the problem, then what broke. */
export function buildReproSteps(input: {
  title: string;
  link: string | null;
  timeline: readonly TimelineItem[];
  problem: ReviewProblem | null;
  formatTime: (offsetMs: number) => string;
}): string {
  const { problem } = input;
  const actions = input.timeline.filter(
    (item) => item.section === "actions" && item.kind !== "lifecycle" && item.kind !== "error" && (problem === null || item.offsetMs <= problem.offsetMs)
  );
  const steps = actions.filter((item, index) => !isFocusBeforeTyping(item, actions[index + 1])).map((item, index) => `${index + 1}. ${describeStep(item)}`);
  const lines = [input.title];
  if (input.link) lines.push(input.link);
  lines.push("", "Steps to reproduce", ...steps);
  if (!problem) return lines.join("\n");

  // Whatever else broke within two seconds is usually the same failure seen from another side.
  const related = deriveProblems(input.timeline).filter(
    (candidate) => candidate.severity === "error" && candidate.offsetMs >= problem.offsetMs && candidate.offsetMs <= problem.offsetMs + 2000 && candidate.id !== problem.id
  );
  lines.push("", `What went wrong at ${input.formatTime(problem.offsetMs)}`, problem.title, ...related.map((candidate) => candidate.title));
  return lines.join("\n");
}
