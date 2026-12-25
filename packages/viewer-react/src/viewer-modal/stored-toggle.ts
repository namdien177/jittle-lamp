import { useState } from "react";

function readToggle(key: string, fallback: boolean): boolean {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? fallback : stored === "true";
  } catch {
    return fallback;
  }
}

/** An on or off choice of this viewer's user, remembered on this device. */
export function useStoredToggle(key: string, fallback: boolean): [boolean, (next: boolean) => void] {
  const [isOn, setOn] = useState(() => readToggle(key, fallback));
  const update = (next: boolean): void => {
    setOn(next);
    try {
      window.localStorage.setItem(key, String(next));
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this view.
    }
  };
  return [isOn, update];
}
