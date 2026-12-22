import type { TimelineItem } from "@jittle-lamp/shared";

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
