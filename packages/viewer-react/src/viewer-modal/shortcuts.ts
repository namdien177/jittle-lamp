import { useEffect, useRef, useState } from "react";

// One key per review job. Single-key shortcuts can be switched off (WCAG 2.1.4) from the shortcut
// list; the choice is remembered on this device.

const STORAGE_KEY = "jl-viewer-shortcuts";

export type ShortcutHandlers = Readonly<Record<string, (event: KeyboardEvent) => void>>;

export function readShortcutsEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function useShortcutsPreference(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(() => (typeof window === "undefined" ? true : readShortcutsEnabled()));
  const update = (next: boolean): void => {
    setEnabled(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this view.
    }
  };
  return [enabled, update];
}

const TYPING = "input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]:not([contenteditable=false])";
// These use the arrow keys, Space or Enter themselves.
const OWNS_ARROWS = "input[type=range], [role=menu], [role=tablist], [role=separator]";
const OWNS_SPACE = "button, a, summary, input, [role=menuitem]";

/** Whether a key press belongs to the element that has focus (`clicked` got it from a click) rather than to the viewer. */
export function keyBelongsToTarget(target: EventTarget | null, key: string, clicked: Element | null = null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(TYPING)) return true;
  if (key.startsWith("Arrow")) return target.closest(OWNS_ARROWS) !== null;
  if (key !== " " && key !== "Enter") return false;
  // A click leaves focus on the row or button. Space then means play, as it does in any player;
  // it presses the button only for someone who reached it with the keyboard.
  const owner = target.closest(OWNS_SPACE);
  return owner !== null && owner !== clicked;
}

/** Window-level shortcuts; each binding is looked up by `event.key`. */
export function useShortcuts(handlers: ShortcutHandlers, enabled: boolean): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    if (!enabled) return;
    let clicked: Element | null = null;
    const onPointerDown = (event: PointerEvent): void => {
      clicked = event.target instanceof Element ? event.target.closest("button, a") : null;
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (event.target !== clicked) clicked = null;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const handler = latest.current[event.key];
      if (!handler || keyBelongsToTarget(event.target, event.key, clicked)) return;
      // A dialog on top of the viewer keeps its keys.
      if (document.querySelector("[aria-modal=true]:not(.jl-vm-modal), [role=dialog][data-open], [role=alertdialog][data-open]")) return;
      event.preventDefault();
      handler(event);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled]);
}
