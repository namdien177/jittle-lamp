import { describe, expect, test } from "bun:test";

import type { ApiEvidenceSummary } from "../apps/evidence-web/src/api";
import {
  dayLabel,
  describeContents,
  describeFilter,
  describePage,
  findNeighbours,
  formatDuration,
  groupByDay,
  idsBetween,
  pageCount,
  readLibraryState,
  readList,
  readPage,
  searchTermFrom,
  suggestOptions,
  toggleId
} from "../apps/evidence-web/src/library/library-model";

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

  test("suggests the people and tags whose name matches", () => {
    const people = [{ id: "p", name: "Priya Nair" }, { id: "a", name: "Ada Okafor" }, { id: "m", name: "Primrose Lind" }];
    expect(suggestOptions(people, "PRI", []).map((person) => person.id)).toEqual(["p", "m"]);
    expect(suggestOptions(people, "pri", ["p"]).map((person) => person.id)).toEqual(["m"]);
    expect(suggestOptions(people, "p", [])).toEqual([]);
    expect(suggestOptions(people, "checkout", [])).toEqual([]);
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

describe("pages", () => {
  test("say where they are in the whole list", () => {
    expect(describePage(2, 50, 21_304)).toBe(`51 to 100 of ${(21_304).toLocaleString()}`);
    expect(describePage(3, 40, 140)).toBe("101 to 140 of 140");
    expect(describePage(1, 0, 0)).toBe("0 recordings");
  });

  test("a broken page number means the first page", () => {
    expect(readPage(new URLSearchParams("page=7"))).toBe(7);
    expect(readPage(new URLSearchParams("page=-2"))).toBe(1);
    expect(readPage(new URLSearchParams("page=last"))).toBe(1);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(100)).toBe(2);
    expect(pageCount(101)).toBe(3);
  });
});

describe("filters", () => {
  test("read from the address and toggle", () => {
    expect(readList(new URLSearchParams("tags=a, b,,"), "tags")).toEqual(["a", "b"]);
    expect(toggleId(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleId(["b"], "a")).toEqual(["b", "a"]);
  });

  test("name the one that is set and count several", () => {
    const priya = { id: "p", name: "Priya Nair" };
    expect(describeFilter("Recorded by", ["person", "people"], [], 0)).toBe("Recorded by");
    expect(describeFilter("Recorded by", ["person", "people"], [priya], 1)).toBe("Priya Nair");
    // Someone who left the organisation has no name to show.
    expect(describeFilter("Recorded by", ["person", "people"], [], 1)).toBe("1 person");
    expect(describeFilter("Recorded by", ["person", "people"], [priya], 2)).toBe("2 people");
  });
});

test("rows name only what a recording has", () => {
  expect(describeContents({ actionCount: 28, requestCount: 1 })).toBe("28 actions, 1 request");
  expect(describeContents({ actionCount: null, requestCount: 3 })).toBe("3 requests");
  expect(describeContents({ actionCount: null, requestCount: null })).toBe("Video only");
  expect(formatDuration(59_600)).toBe("1:00");
});

test("a range runs from the last ticked recording, in either direction", () => {
  const ids = ["a", "b", "c", "d"];
  expect(idsBetween(ids, "b", "d")).toEqual(["b", "c", "d"]);
  expect(idsBetween(ids, "d", "b")).toEqual(["b", "c", "d"]);
  expect(idsBetween(ids, null, "c")).toEqual(["c"]);
  // The last one ticked was on another page.
  expect(idsBetween(ids, "z", "c")).toEqual(["c"]);
});

describe("moving between recordings", () => {
  test("stops at both ends of the list", () => {
    expect(findNeighbours(["a", "b", "c"], "b")).toEqual({ position: 2, previousId: "a", nextId: "c" });
    expect(findNeighbours(["a", "b"], "a")?.previousId).toBeNull();
    expect(findNeighbours(["a", "b"], "b")?.nextId).toBeNull();
    expect(findNeighbours(["a"], "z")).toBeNull();
  });

  test("ignores history entries the library did not write", () => {
    expect(readLibraryState({ fromLibrary: true, recordingIds: ["a", 4] })).toEqual({ fromLibrary: true, recordingIds: ["a"] });
    expect(readLibraryState(null)).toBeNull();
    expect(readLibraryState({ fromLibrary: true })).toBeNull();
  });
});
