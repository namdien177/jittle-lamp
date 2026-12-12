// SQL and API samples can expand. Other rows are fixed by .jl-vm-row.
export const evidenceRowHeight = 40;

export function rowOffsets(rows: readonly { id: string }[], heights: ReadonlyMap<string, number>): number[] {
  const offsets = [0];
  for (const row of rows) offsets.push(offsets.at(-1)! + (heights.get(row.id) ?? evidenceRowHeight));
  return offsets;
}

export function getRowWindow(offsets: readonly number[], scrollTop: number, height: number, overscan = 8) {
  const count = offsets.length - 1;
  let first = 0;
  let high = Math.max(0, count - 1);
  while (first < high) {
    const middle = Math.ceil((first + high) / 2);
    if (offsets[middle]! > scrollTop) {
      high = middle - 1;
      continue;
    }
    first = middle;
  }
  const start = Math.max(0, first - overscan);
  const end = Math.min(count, first + Math.ceil(Math.max(height, evidenceRowHeight) / evidenceRowHeight) + overscan);
  return { start, end, before: offsets[start]!, after: offsets[count]! - offsets[end]! };
}
