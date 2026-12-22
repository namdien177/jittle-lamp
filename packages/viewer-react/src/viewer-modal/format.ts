export function formatCommentTime(value: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

export function statusTone(code: number | null): "ok" | "warn" | "err" | "" {
  if (code === null) return "";
  if (code >= 200 && code < 300) return "ok";
  if (code >= 500) return "err";
  if (code >= 400) return "warn";
  return "";
}

/** 0:26, or 1:02:09 for recordings over an hour. */
export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = (total % 60).toString().padStart(2, "0");
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2, "0")}:${rest}`;
  return `${minutes}:${rest}`;
}

/** A timeline offset for a row; negative for requests from before the recording started. */
export function formatRowTime(offsetMs: number): string {
  if (offsetMs < 0) return `-${formatClock(-offsetMs / 1000)}`;
  return formatClock(offsetMs / 1000);
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  return formatClock(ms / 1000);
}

export type CommentPart = { type: "text"; text: string } | { type: "time"; text: string; seconds: number };

const TIME_PATTERN = /(?<![\d:])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\d:])/g;

/** Splits a comment on the times in it, so 0:26 can jump the video. Times past the end stay text. */
export function splitCommentTimes(body: string, durationSeconds: number): CommentPart[] {
  const parts: CommentPart[] = [];
  let from = 0;
  for (const match of body.matchAll(TIME_PATTERN)) {
    const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    if (seconds > durationSeconds + 1) continue;
    if (match.index > from) parts.push({ type: "text", text: body.slice(from, match.index) });
    parts.push({ type: "time", text: match[0], seconds });
    from = match.index + match[0].length;
  }
  if (from < body.length) parts.push({ type: "text", text: body.slice(from) });
  return parts;
}

/** The moment a comment is about: the time it opens with. */
export function commentMoment(body: string, durationSeconds: number): number | null {
  const first = splitCommentTimes(body.trimStart(), durationSeconds)[0];
  if (first?.type !== "time") return null;
  return first.seconds;
}
