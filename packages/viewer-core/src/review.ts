import { deriveProblems, formatRowTime, type ReviewProblem, type TimelineItem, type TimelineLaneSeverity, type TimelineSection } from "@jittle-lamp/shared";

// What a reviewer needs beyond the raw timeline and its problems: which action each request and log
// line followed, and the steps that lead to a failure.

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
  // Something said aloud: always shown, and never the cause of what follows it.
  | { type: "voice"; id: string; item: Item }
  // What happened before the first action, usually the page loading.
  | { type: "quiet"; id: string; quiet: QuietGroup };

function isUserAction(item: ActivitySource): boolean {
  return item.section === "actions" && item.kind !== "error";
}

function isLoud(item: ActivitySource): boolean {
  return item.severity === "error" || item.severity === "warn";
}

function foldQuiet(id: string, followers: readonly ActivitySource[], expandedGroups: ReadonlySet<string>): QuietGroup | null {
  const quiet = followers.filter((item) => item.section !== "voice" && !isLoud(item));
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
      if (item.section === "voice") {
        rows.push({ type: "voice", id: item.id, item });
        continue;
      }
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
  lines.push("", `What went wrong at ${formatRowTime(problem.offsetMs)}`, problem.title, ...related.map((candidate) => candidate.title));
  return lines.join("\n");
}
