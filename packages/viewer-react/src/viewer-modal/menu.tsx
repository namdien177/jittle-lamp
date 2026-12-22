import { useEffect, useId, useRef, useState } from "react";
import type * as React from "react";

export type ViewerMenuItem = {
  key: string;
  label: string;
  icon: React.ReactNode;
  hint?: string;
  disabled?: boolean;
  separated?: boolean;
  onSelect: () => void;
};

/** A menu button: arrow keys move, Escape closes and returns focus, a click outside closes. */
export function ViewerMenu(props: {
  label: string;
  trigger: React.ReactNode;
  triggerClassName: string;
  tip?: string;
  /** Read when the menu opens, so entries can name the current moment. */
  items: () => readonly ViewerMenuItem[];
}): React.JSX.Element {
  const [items, setItems] = useState<readonly ViewerMenuItem[] | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const open = items !== null;

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setItems(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setItems(null);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setItems(null);
      return;
    }
    const entries = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? []);
    const current = entries.indexOf(document.activeElement as HTMLButtonElement);
    const target = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: entries.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    entries[(target + entries.length) % entries.length]?.focus();
  };

  return (
    <div className="jl-vm-menu" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className={props.triggerClassName}
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-tip={open ? undefined : props.tip}
        onClick={() => setItems(open ? null : props.items())}
      >
        {props.trigger}
      </button>
      {items ? (
        <div className="jl-vm-menu-list" role="menu" id={menuId} aria-label={props.label}>
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="jl-vm-menu-item"
              data-separated={item.separated ? "true" : undefined}
              disabled={item.disabled}
              onClick={() => {
                setItems(null);
                triggerRef.current?.focus();
                item.onSelect();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.hint ? <span className="jl-vm-menu-hint">{item.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
