import { describe, expect, test } from "bun:test";
import type { ReviewProblem } from "@jittle-lamp/viewer-core";

import { commentMoment, splitCommentTimes } from "../packages/viewer-react/src/viewer-modal/format";
import { formatJson, tokenizeJson } from "../packages/viewer-react/src/viewer-modal/json-view";
import { navigateProblems } from "../packages/viewer-react/src/viewer-modal/problem-bar";
import { splitActionLabel } from "../packages/viewer-react/src/viewer-modal/row-label";
import { clusterPins, marksNear } from "../packages/viewer-react/src/viewer-modal/timeline";

describe("times in comments", () => {
  test("a time inside the recording becomes a link, the text around it stays", () => {
    expect(splitCommentTimes("0:26 total is wrong, see 1:05", 90)).toEqual([
      { type: "time", text: "0:26", seconds: 26 },
      { type: "text", text: " total is wrong, see " },
      { type: "time", text: "1:05", seconds: 65 }
    ]);
  });

  test("times past the end and numbers that only look like times stay text", () => {
    expect(commentMoment("Broke at 2:30", 60)).toBeNull();
    expect(commentMoment("ratio 16:9", 3600)).toBeNull();
    expect(commentMoment("No time here", 60)).toBeNull();
  });

  test("the first time says what the comment is about", () => {
    expect(commentMoment("0:05 then 0:09", 60)).toBe(5);
  });
});

describe("action labels", () => {
  test("the verb and the target read apart", () => {
    expect(splitActionLabel('Click "Place order" button')).toEqual({ tab: null, verb: "Click", target: "Place order", rest: "button" });
    expect(splitActionLabel('[Tab 2] Navigate to "Orders"')).toMatchObject({ tab: "Tab 2", verb: "Navigate to", target: "Orders" });
    expect(splitActionLabel("click #save")).toMatchObject({ verb: "Click", target: "#save" });
  });

  test("a label without a known verb is shown as it is", () => {
    expect(splitActionLabel("Something unusual")).toMatchObject({ verb: "", target: "Something unusual" });
  });
});

function problem(id: string, offsetMs: number): ReviewProblem {
  return { id, offsetMs, severity: "error", source: "request", title: id, cause: null };
}

describe("moving between problems", () => {
  const problems = [problem("a", 1000), problem("b", 5000), problem("c", 9000)];

  test("starts at the first problem and wraps around at both ends", () => {
    expect(navigateProblems(problems, null, -1).next?.id).toBe("a");
    expect(navigateProblems(problems, "c", 9000).next?.id).toBe("a");
    expect(navigateProblems(problems, "a", 1000).previous?.id).toBe("c");
  });

  test("continues from the open problem, or from the video when none is open", () => {
    expect(navigateProblems(problems, "b", 0)).toMatchObject({ next: { id: "c" }, previous: { id: "a" } });
    expect(navigateProblems(problems, null, 6000).next?.id).toBe("c");
  });

  test("has nowhere to go without problems", () => {
    expect(navigateProblems([], null, 0)).toMatchObject({ next: null, previous: null });
  });
});

describe("timeline pins", () => {
  test("pins that would overlap join the first one", () => {
    const clusters = clusterPins([{ id: "a", seconds: 1 }, { id: "b", seconds: 1.1 }, { id: "c", seconds: 60 }], 100);
    expect(clusters).toHaveLength(2);
  });

  test("the hover text names the worst things nearby, in time order", () => {
    const mark = (id: string, offsetMs: number, severity: "error" | "info") => ({ id, offsetMs, severity, lane: "network" as const, label: id, durationMs: null });
    const marks = [mark("calm", 900, "info"), mark("late", 1100, "error"), mark("far", 9000, "error")];
    expect(marksNear(marks, 1, 0.5, 1).map((entry) => entry.id)).toEqual(["late"]);
    expect(marksNear(marks, 5, 0.5)).toEqual([]);
  });
});

describe("bodies", () => {
  test("JSON is laid out and other text is left alone", () => {
    expect(formatJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(formatJson("plain text")).toBeNull();
    expect(formatJson('{"cut off')).toBeNull();
  });

  test("tokens put the text back together and tell keys from values", () => {
    const text = '{"ok": true, "note": "a \\"quoted\\" 12", "n": -1.5}';
    const tokens = tokenizeJson(text);
    expect(tokens.map((token) => token.text).join("")).toBe(text);
    expect(tokens.filter((token) => token.type !== "plain").map((token) => token.type)).toEqual(["key", "word", "key", "string", "key", "number"]);
  });
});
