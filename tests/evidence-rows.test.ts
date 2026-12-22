import { expect, test } from "bun:test";
import type { TimelineItem } from "@jittle-lamp/shared";

import { buildViewerRows, findPrimaryHost, linkAtTime, readStartSeconds, type StreamFilter } from "../apps/evidence-web/src/evidence-rows";

let seq = 0;
function item(section: TimelineItem["section"], kind: TimelineItem["kind"], offsetMs: number, label: string, payload: Record<string, unknown>): TimelineItem {
  seq += 1;
  return { id: `${section}-${seq}`, seq, at: "2026-01-01T00:00:00.000Z", offsetMs, section, kind, label, tags: [], payload: { kind, ...payload } } as unknown as TimelineItem;
}
function click(offsetMs: number, label: string): TimelineItem {
  return item("actions", "interaction", offsetMs, label, { type: "click" });
}
function request(offsetMs: number, status: number, body: string, url = "https://shop.test/api/orders"): TimelineItem {
  return item("network", "network", offsetMs, `POST ${url}`, {
    method: "POST",
    url,
    status,
    request: { headers: [], cookies: [] },
    response: { headers: [], setCookieHeaders: [], setCookies: [], body: { disposition: "captured", encoding: "utf8", value: body } }
  });
}

const pay = click(1000, "Click Pay");
const retry = click(3000, "Click Retry");
const ok = request(1100, 200, "fine");
const failed = request(1200, 500, "TAX_RATE_MISSING");
const log = item("console", "console", 1300, "Order failed", { level: "error", message: "Order failed", args: [] });
const recording = item("actions", "lifecycle", 0, "Recording started", {});
const timeline = [recording, pay, ok, failed, log, retry];

test("activity holds actions, requests and logs in order, without recorder events", () => {
  const filter: StreamFilter = { tab: "activity", query: "", subtype: "all", problemsOnly: false, stepId: null };
  const rows = buildViewerRows({ timeline, filter, mergeGroups: [], steps: [], selectedIds: new Set() });
  expect(rows.map((row) => row.id)).toEqual([pay.id, ok.id, failed.id, log.id, retry.id]);
});

test("a link without a time stays as it is, and a broken time is ignored", () => {
  expect(linkAtTime("https://jl.test/evidence/1", null)).toBe("https://jl.test/evidence/1");
  expect(readStartSeconds(new URLSearchParams("t=soon"))).toBeNull();
  expect(readStartSeconds(new URLSearchParams("t=-4"))).toBeNull();
  expect(readStartSeconds(new URLSearchParams())).toBeNull();
});

test("the busiest host is the one rows leave out", () => {
  expect(findPrimaryHost([ok, failed, request(5, 200, "", "https://cdn.test/a.js")])).toBe("shop.test");
  expect(findPrimaryHost([pay])).toBe("");
});
