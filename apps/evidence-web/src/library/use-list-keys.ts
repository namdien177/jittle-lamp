import { useEffect, useRef } from "react";

import { hasOpenOverlay, isTypingTarget } from "../lib/typing-target";
import { recordingLinkAttribute } from "./recording-list";

const STEPS: Readonly<Record<string, number>> = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 };

function moveFocus(list: HTMLElement, step: number): void {
  const links = Array.from(list.querySelectorAll<HTMLElement>(`[${recordingLinkAttribute}]`));
  // Focus may be on a row's checkbox or menu; the row's own link is still where we are.
  const current = document.activeElement?.closest("li")?.querySelector<HTMLElement>(`[${recordingLinkAttribute}]`);
  const index = current ? links.indexOf(current) : -1;
  const next = index === -1 ? links[0] : links[Math.min(links.length - 1, Math.max(0, index + step))];
  next?.focus({ preventScroll: true });
  next?.closest("li")?.scrollIntoView({ block: "nearest" });
}

/** J and K (or the arrows) move through the list, X ticks, / searches, Escape clears. */
export function useListKeys(input: {
  listRef: React.RefObject<HTMLElement | null>;
  onToggle: (recordingId: string, isRange: boolean) => void;
  onSearch: () => void;
  onClearSelection: () => void;
}): void {
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const list = latest.current.listRef.current;
      if (!list || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || hasOpenOverlay()) return;
      const step = STEPS[event.key];
      if (step !== undefined) {
        event.preventDefault();
        moveFocus(list, step);
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        latest.current.onSearch();
        return;
      }
      if (event.key === "Escape") {
        latest.current.onClearSelection();
        return;
      }
      if (event.key.toLowerCase() !== "x") return;
      const id = document.activeElement?.closest("li")?.querySelector(`[${recordingLinkAttribute}]`)?.getAttribute(recordingLinkAttribute);
      if (id) latest.current.onToggle(id, event.shiftKey);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
