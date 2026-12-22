export { commentMoment, formatClock, formatRowTime, splitCommentTimes, type CommentPart } from "@jittle-lamp/shared";
import { formatClock } from "@jittle-lamp/shared";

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

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  return formatClock(ms / 1000);
}
