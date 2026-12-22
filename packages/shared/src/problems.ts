import type { TimelineItem } from "./timeline";

// What went wrong in a recording. The viewer and the AI endpoints both read this, so an agent and a
// person looking at the same recording see the same problems.

export type TimelineLaneSeverity = "debug" | "info" | "warn" | "error";

type NetworkPayload = Extract<TimelineItem["payload"], { kind: "network" }>;

function networkSeverity(payload: NetworkPayload): TimelineLaneSeverity {
  // A request that never completed is an error whatever its status.
  if (payload.failureText) return "error";
  const status = payload.status ?? 0;
  if (status >= 500) return "error";
  if (status >= 400) return "warn";
  return "info";
}

/** How bad one timeline item is. The lanes, the activity stream and the problem list all use this. */
export function timelineSeverity(item: Pick<TimelineItem, "payload">): TimelineLaneSeverity {
  const { payload } = item;
  if (payload.kind === "network") return networkSeverity(payload);
  // Console entries keep their level.
  if (payload.kind === "console") return payload.level;
  // An uncaught page error reads as a console error.
  if (payload.kind === "error") return "error";
  if (payload.kind === "lifecycle" && payload.phase === "failed") return "error";
  return "info";
}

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
