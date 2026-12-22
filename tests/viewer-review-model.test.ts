import { describe, expect, test } from "bun:test";

import { formatOffset, type TimelineItem } from "@jittle-lamp/shared";
import {
  buildActivityRows,
  buildReproSteps,
  deriveProblems,
  keepProblemsWithCause,
  problemIndexAt,
  problemsToVisit,
  timelineSeverity
} from "@jittle-lamp/viewer-core";

let seq = 0;
function item(offsetMs: number, section: TimelineItem["section"], payload: TimelineItem["payload"], label: string): TimelineItem {
  seq += 1;
  return { id: `${section}-${seq}`, offsetMs, seq, at: "2026-12-01T00:00:00.000Z", kind: payload.kind, section, label, payload };
}

const click = (offsetMs: number, name: string, selector = `#${name}`): TimelineItem =>
  item(offsetMs, "actions", { kind: "interaction", type: "click", selector }, `Click "${name}" button`);
const typeInto = (offsetMs: number, name: string, selector = `#${name}`): TimelineItem =>
  item(offsetMs, "actions", { kind: "interaction", type: "input", selector }, `Input "${name}" field`);
const open = (offsetMs: number, url: string): TimelineItem =>
  item(offsetMs, "actions", { kind: "interaction", type: "navigation", url }, `Navigate to "${url}"`);
const pageError = (offsetMs: number, message: string): TimelineItem =>
  item(offsetMs, "actions", { kind: "error", message, source: "page" }, message);
const log = (offsetMs: number, level: "debug" | "info" | "warn" | "error", message: string): TimelineItem =>
  item(offsetMs, "console", { kind: "console", level, message, args: [] }, message);
const request = (offsetMs: number, status: number | undefined, path = "/api/orders", failureText?: string): TimelineItem =>
  item(
    offsetMs,
    "network",
    {
      kind: "network",
      method: "POST",
      url: `https://shop.example${path}`,
      request: { headers: [], cookies: [] },
      ...(status === undefined ? {} : { status }),
      ...(failureText === undefined ? {} : { failureText })
    },
    `POST ${path}`
  );
const source = (entry: TimelineItem) => ({ ...entry, severity: timelineSeverity(entry) });

describe("problems", () => {
  test("names failed requests, page errors and console errors in time order", () => {
    const problems = deriveProblems([request(100, 200), request(200, 500), request(250, undefined, "/api/tax", "net::ERR_FAILED"), log(300, "error", "Order failed\n  at pay()"), pageError(400, "TypeError: x is undefined")]);
    expect(problems.map((problem) => [problem.source, problem.title])).toEqual([
      ["request", "POST /api/orders returned 500"],
      ["request", "POST /api/tax failed: net::ERR_FAILED"],
      ["console", "Order failed"],
      ["page", "TypeError: x is undefined"]
    ]);
  });

  test("says what the user did just before each problem", () => {
    const problems = deriveProblems([request(5, 500), click(100, "Pay"), request(200, 500)]);
    expect(problems.map((problem) => problem.cause)).toEqual([null, 'Click "Pay" button']);
  });

  test("console warnings and requests from before the recording are not problems", () => {
    expect(deriveProblems([log(10, "warn", "deprecated"), request(-50, 500)])).toEqual([]);
  });

  test("4xx answers are only stepped through when nothing worse happened", () => {
    const refused = request(100, 422);
    expect(problemsToVisit(deriveProblems([refused])).map((problem) => problem.id)).toEqual([refused.id]);
    const broken = request(200, 500);
    expect(problemsToVisit(deriveProblems([refused, broken])).map((problem) => problem.id)).toEqual([broken.id]);
  });

  test("finds the problem at the playhead", () => {
    const problems = deriveProblems([request(1000, 500), request(3000, 500)]);
    expect(problemIndexAt(problems, 0)).toBe(-1);
    expect(problemIndexAt(problems, 1000)).toBe(0);
    expect(problemIndexAt(problems, 2999)).toBe(1);
    expect(problemIndexAt([], 500)).toBe(-1);
  });
});

describe("activity rows", () => {
  const pay = click(1000, "Pay");
  const quietRequest = request(1100, 200);
  const failedRequest = request(1200, 500);
  const quietLog = log(1300, "info", "sent");
  const next = click(2000, "Retry");
  const items = [pay, quietRequest, failedRequest, quietLog, next].map(source);

  test("counts what went fine on the action and keeps failures visible under it", () => {
    const rows = buildActivityRows(items, new Set());
    expect(rows.map((row) => row.type)).toEqual(["action", "event", "action"]);
    expect(rows[0]).toMatchObject({ quiet: { id: pay.id, requests: 1, logs: 1, itemIds: [quietRequest.id, quietLog.id], expanded: false } });
    expect(rows[1]?.id).toBe(failedRequest.id);
    // Nothing followed the last action.
    expect(rows[2]).toMatchObject({ id: next.id, quiet: null });
  });

  test("an expanded group lists every request and log once, in time order", () => {
    const rows = buildActivityRows(items, new Set([pay.id]));
    expect(rows.map((row) => row.id)).toEqual([pay.id, quietRequest.id, failedRequest.id, quietLog.id, next.id]);
  });

  test("events before the first action and an empty timeline are handled", () => {
    expect(buildActivityRows([source(request(0, 200))], new Set())).toMatchObject([{ type: "quiet", quiet: { id: "start", requests: 1 } }]);
    expect(buildActivityRows([], new Set())).toEqual([]);
  });

  test("a page error is something that happened, not something the user did", () => {
    const crash = source(pageError(1500, "Boom"));
    expect(buildActivityRows([source(pay), crash], new Set()).map((row) => row.type)).toEqual(["action", "event"]);
  });

  test("problems only keeps each failure with the action before it", () => {
    const calm = source(click(10, "Menu"));
    expect(keepProblemsWithCause([calm, ...items]).map((entry) => entry.id)).toEqual([pay.id, failedRequest.id]);
  });
});

describe("steps to reproduce", () => {
  test("lists the actions up to the problem and what broke, joining focus and typing", () => {
    const timeline = [open(0, "https://shop.example/cart"), click(100, "Email"), typeInto(200, "Email"), click(1000, "Pay"), request(1100, 500), log(1200, "error", "Order failed"), click(9000, "Close")];
    const problem = problemsToVisit(deriveProblems(timeline))[0]!;
    expect(buildReproSteps({ title: "Checkout fails", link: "https://web.example/evidence/1?t=1", timeline, problem, formatTime: formatOffset })).toBe(
      [
        "Checkout fails",
        "https://web.example/evidence/1?t=1",
        "",
        "Steps to reproduce",
        "1. Open https://shop.example/cart",
        '2. Input "Email" field',
        '3. Click "Pay" button',
        "",
        "What went wrong at 00:01",
        "POST /api/orders returned 500",
        "Order failed"
      ].join("\n")
    );
  });

  test("lists every action when nothing went wrong", () => {
    const text = buildReproSteps({ title: "Tour", link: null, timeline: [click(0, "A"), click(10, "B")], problem: null, formatTime: formatOffset });
    expect(text).toBe('Tour\n\nSteps to reproduce\n1. Click "A" button\n2. Click "B" button');
  });
});
