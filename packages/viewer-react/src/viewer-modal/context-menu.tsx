import { useEffect, useRef } from "react";
import type * as React from "react";

import type { ViewerModalProps } from "./types";

type Entry = { label: string; run: (() => void) | undefined };

function menuEntries(props: ViewerModalProps): Entry[] {
  const { rowId, kind, canMerge, canUnmerge } = props.contextMenu;
  if (rowId === null) return [];
  const entries: Entry[] = [{ label: "Show details", run: props.onContextMenuDetails }];
  if (kind === "network") {
    entries.push({ label: "Copy cURL", run: () => props.onCopyCurl?.(rowId) }, { label: "Copy response", run: () => props.onCopyResponse?.(rowId) });
  }
  if (canMerge) entries.push({ label: "Merge actions", run: props.onContextMenuMerge });
  if (canUnmerge) entries.push({ label: "Undo merge", run: props.onContextMenuUnmerge });
  return entries;
}

/** The right-click menu of a row, kept inside the window. */
export function RowContextMenu(props: ViewerModalProps): React.JSX.Element | null {
  const { contextMenu: menu, onContextMenuClose } = props;
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menu.open) return;
    const element = menuRef.current;
    if (element) {
      const { width, height } = element.getBoundingClientRect();
      element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - width - 8))}px`;
      element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - height - 8))}px`;
      element.querySelector<HTMLButtonElement>("button")?.focus();
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (!element?.contains(event.target as Node)) onContextMenuClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menu.open, menu.x, menu.y, onContextMenuClose]);

  if (!menu.open || menu.rowId === null) return null;
  return (
    <div
      ref={menuRef}
      className="jl-vm-menu-list jl-vm-ctx-menu"
      role="menu"
      aria-label="Row options"
      style={{ left: menu.x, top: menu.y }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const direction = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (direction === undefined) return;
        event.preventDefault();
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + direction + buttons.length) % buttons.length]?.focus();
      }}
    >
      {menuEntries(props).map((entry) => (
        <button
          key={entry.label}
          type="button"
          role="menuitem"
          className="jl-vm-menu-item"
          onClick={() => {
            entry.run?.();
            onContextMenuClose();
          }}
        >
          <span>{entry.label}</span>
        </button>
      ))}
    </div>
  );
}
