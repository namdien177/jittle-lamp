import { expect, test } from "bun:test";
import { evidenceRowHeight, getRowWindow, rowOffsets } from "../packages/viewer-react/src/viewer-modal/row-window";

test("windowed timelines keep DOM work bounded at the start, middle and end", () => {
  for (const count of [0, 1, 101, 10000]) {
    for (const scroll of [0, 500, 200000, 9999999]) {
      const offsets = Array.from({ length: count + 1 }, (_, index) => index * evidenceRowHeight);
      const range = getRowWindow(offsets, scroll, 600);
      expect(range.start).toBeGreaterThanOrEqual(0);
      expect(range.end).toBeLessThanOrEqual(count);
      expect(range.end - range.start).toBeLessThanOrEqual(Math.ceil(600 / evidenceRowHeight) + 16);
      expect(range.before + (range.end - range.start) * evidenceRowHeight + range.after).toBe(count * evidenceRowHeight);
      if (count) expect(range.end).toBeGreaterThan(range.start);
    }
  }
});

test("expanded SQL samples count toward scroll position without mounting the full list", () => {
  const rows = ["a", "sql", "b", "c", "d", "e"].map(id => ({ id }));
  const offsets = rowOffsets(rows, new Map([["sql", 440]]));
  expect(getRowWindow(offsets, 450, 40, 0)).toMatchObject({ start: 1, before: evidenceRowHeight });
  const afterSample = evidenceRowHeight + 440;
  expect(getRowWindow(offsets, afterSample, evidenceRowHeight, 0)).toEqual({ start: 2, end: 3, before: afterSample, after: 3 * evidenceRowHeight });
});
