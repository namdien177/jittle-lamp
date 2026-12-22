import { describe, expect, test } from "bun:test";

import type { ApiEvidenceSummary } from "../apps/evidence-web/src/api";
import { dayLabel, describeContents, formatDuration, groupByDay, pageCount, readLibraryState, readPage, searchTermFrom } from "../apps/evidence-web/src/library/library-model";

const now = new Date(2026, 11, 22, 9, 30).getTime();
const at = (month: number, day: number, hour: number, year = 2026): number => new Date(year, month - 1, day, hour).getTime();
const recording = (id: string, createdAt: number): ApiEvidenceSummary => ({ id, createdAt }) as ApiEvidenceSummary;

describe("search", () => {
  const id = "01a29cf8-f495-76e1-be27-d084b03adf8d";

  test("a pasted link finds its recording, not its organisation", () => {
    expect(searchTermFrom(` https://jl.test/evidence/${id}?orgId=63009efc-8b6f-4e28-8d7d-5772422cac55&t=26 `)).toBe(id);
  });

  test("words, ids and other links stay as typed", () => {
    expect(searchTermFrom("  checkout 500 ")).toBe("checkout 500");
    expect(searchTermFrom(id)).toBe(id);
    expect(searchTermFrom("https://jl.test/test-cases")).toBe("https://jl.test/test-cases");
  });
});

describe("days", () => {
  test("recent days have names and older ones a date", () => {
    expect(dayLabel(at(12, 22, 0), now)).toBe("Today");
    expect(dayLabel(at(12, 21, 23), now)).toBe("Yesterday");
    expect(dayLabel(at(12, 20, 23), now)).toContain("20");
    expect(dayLabel(at(12, 20, 23), now)).not.toContain("2026");
    expect(dayLabel(at(12, 20, 23, 2025), now)).toContain("2025");
  });

  test("recordings of one day stay together, in order", () => {
    const days = groupByDay([recording("a", at(12, 22, 9)), recording("b", at(12, 22, 1)), recording("c", at(12, 21, 23))], now);
    expect(days.map((day) => [day.label, day.recordings.map((entry) => entry.id)])).toEqual([["Today", ["a", "b"]], ["Yesterday", ["c"]]]);
    expect(groupByDay([], now)).toEqual([]);
  });
});

test("a broken page number means the first page", () => {
  expect(readPage(new URLSearchParams("page=7"))).toBe(7);
  expect(readPage(new URLSearchParams("page=-2"))).toBe(1);
  expect(readPage(new URLSearchParams("page=last"))).toBe(1);
  expect(pageCount(0)).toBe(1);
  expect(pageCount(100)).toBe(2);
  expect(pageCount(101)).toBe(3);
});

test("rows name only what a recording has", () => {
  expect(describeContents({ actionCount: 28, requestCount: 1 })).toBe("28 actions, 1 request");
  expect(describeContents({ actionCount: null, requestCount: 3 })).toBe("3 requests");
  expect(describeContents({ actionCount: null, requestCount: null })).toBe("Video only");
  expect(formatDuration(59_600)).toBe("1:00");
});

test("ignores history entries the library did not write", () => {
  expect(readLibraryState({ fromLibrary: true, recordingIds: ["a", 4] })).toEqual({ fromLibrary: true, recordingIds: ["a"] });
  expect(readLibraryState(null)).toBeNull();
  expect(readLibraryState({ fromLibrary: true })).toBeNull();
});
