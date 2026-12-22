import { expect, test } from "bun:test";
import { evidenceRowHeight, getRowWindow, rowOffsets } from "../packages/viewer-react/src/viewer-modal/row-window";

test("expanded SQL samples count toward scroll position without mounting the full list", () => {
  const rows = ["a", "sql", "b", "c", "d", "e"].map(id => ({ id }));
  const offsets = rowOffsets(rows, new Map([["sql", 440]]));
  expect(getRowWindow(offsets, 450, 40, 0)).toMatchObject({ start: 1, before: evidenceRowHeight });
  const afterSample = evidenceRowHeight + 440;
  expect(getRowWindow(offsets, afterSample, evidenceRowHeight, 0)).toEqual({ start: 2, end: 3, before: afterSample, after: 3 * evidenceRowHeight });
});
