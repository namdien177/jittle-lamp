import type * as React from "react";
import { ChevronDown, ChevronUp, CircleX, TriangleAlert } from "lucide-react";
import { problemIndexAt, type ReviewProblem } from "@jittle-lamp/viewer-core";

import { formatRowTime } from "./format";
import { splitActionLabel } from "./row-label";

// The answer to "what went wrong", above everything else in the panel.

export type ProblemNav = { current: number; previous: ReviewProblem | null; next: ReviewProblem | null };

/** Which problem the reviewer is at, and the ones either side; stepping wraps around. */
export function navigateProblems(problems: readonly ReviewProblem[], openId: string | null, atMs: number): ProblemNav {
  if (problems.length === 0) return { current: -1, previous: null, next: null };
  const opened = problems.findIndex((problem) => problem.id === openId);
  const reached = opened >= 0 ? opened : problemIndexAt(problems, atMs);
  // Before the first one, "next" is the first problem rather than the second.
  const next = problems[(reached + 1) % problems.length] ?? null;
  const previous = problems[(Math.max(reached, 0) - 1 + problems.length) % problems.length] ?? null;
  return { current: Math.max(reached, 0), previous, next };
}

function causeText(cause: string): string {
  const { verb, target } = splitActionLabel(cause);
  return `${verb ? `${verb} ` : ""}${target}`;
}

export function ProblemBar(props: { problems: readonly ReviewProblem[]; nav: ProblemNav; onOpen: (problem: ReviewProblem) => void }): React.JSX.Element | null {
  const { nav, problems } = props;
  const problem = problems[nav.current];
  if (!problem) return null;
  const Icon = problem.severity === "error" ? CircleX : TriangleAlert;
  const step = (target: ReviewProblem | null): void => {
    if (target) props.onOpen(target);
  };
  return (
    <section className="jl-vm-problem" data-severity={problem.severity} aria-label="Problems in this recording">
      <button type="button" className="jl-vm-problem-main" onClick={() => props.onOpen(problem)}>
        <Icon aria-hidden size={17} strokeWidth={2} />
        <span className="jl-vm-problem-text">
          <strong title={problem.title}>{problem.title}</strong>
          <span>
            <span className="jl-vm-num">{formatRowTime(problem.offsetMs)}</span>
            {problem.cause ? ` after ${causeText(problem.cause)}` : null}
          </span>
        </span>
      </button>
      {problems.length > 1 ? (
        <span className="jl-vm-problem-nav">
          <span className="jl-vm-num" aria-live="polite">{nav.current + 1} of {problems.length}</span>
          <button type="button" className="jl-vm-icon" aria-label="Previous problem" data-tip="Previous problem  ⇧E" onClick={() => step(nav.previous)}>
            <ChevronUp aria-hidden size={16} />
          </button>
          <button type="button" className="jl-vm-icon" aria-label="Next problem" data-tip="Next problem  E" onClick={() => step(nav.next)}>
            <ChevronDown aria-hidden size={16} />
          </button>
        </span>
      ) : null}
    </section>
  );
}
