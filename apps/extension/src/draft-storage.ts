import type { CaptureSessionDraft, SessionEvent } from "@jittle-lamp/shared";

export const defaultDraftStorageBudgetBytes = 256 * 1024;

const encoder = new TextEncoder();

export function estimateSerializedBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

function isAnchor(event: SessionEvent, index: number): boolean {
  // The first entry identifies how the session started.
  if (index === 0) return true;
  const { payload } = event;
  return payload.kind === "lifecycle" && (payload.phase === "armed" || payload.phase === "recording");
}

export function createDraftStorageCheckpoint(
  draft: CaptureSessionDraft,
  maxBytes: number = defaultDraftStorageBudgetBytes
): CaptureSessionDraft {
  const checkpoint = { ...draft, events: [] as SessionEvent[] };
  let remaining = maxBytes - estimateSerializedBytes(checkpoint);
  const selected: { index: number; event: SessionEvent }[] = [];

  // The empty array already accounts for both brackets. Only commas cost an extra byte.
  function eventCost(event: SessionEvent) {
    const redacted = redactDurableEvent(event);
    const comma = selected.length === 0 ? 0 : 1;
    return { redacted, bytes: estimateSerializedBytes(redacted) + comma };
  }

  for (let index = draft.events.length - 1; index >= 0; index -= 1) {
    const event = draft.events[index]!;
    if (!isAnchor(event, index)) continue;
    const { redacted, bytes } = eventCost(event);
    if (bytes > remaining) continue;
    remaining -= bytes;
    selected.push({ index, event: redacted });
  }
  for (let index = draft.events.length - 1; index >= 0; index -= 1) {
    const event = draft.events[index]!;
    if (isAnchor(event, index)) continue;
    const { redacted, bytes } = eventCost(event);
    if (bytes > remaining) break;
    remaining -= bytes;
    selected.push({ index, event: redacted });
  }

  selected.sort(compareEventOrder);
  for (const entry of selected) checkpoint.events.push(entry.event);
  return checkpoint;
}

function compareEventOrder(left: { index: number }, right: { index: number }): number {
  return left.index - right.index;
}

function redactDurableEvent(event: SessionEvent): SessionEvent {
  if (event.payload.kind !== "network") {
    return event;
  }

  return {
    ...event,
    payload: {
      kind: "network",
      method: event.payload.method,
      url: event.payload.url,
      ...(event.payload.subtype ? { subtype: event.payload.subtype } : {}),
      ...(typeof event.payload.status === "number" ? { status: event.payload.status } : {}),
      ...(event.payload.statusText ? { statusText: event.payload.statusText } : {}),
      ...(typeof event.payload.durationMs === "number" ? { durationMs: event.payload.durationMs } : {}),
      ...(event.payload.requestId ? { requestId: event.payload.requestId } : {}),
      request: {
        headers: [],
        cookies: []
      },
      ...(event.payload.response
        ? {
            response: {
              headers: [],
              setCookieHeaders: [],
              setCookies: []
            }
          }
        : {}),
      ...(event.payload.failureText ? { failureText: event.payload.failureText } : {})
    }
  };
}
