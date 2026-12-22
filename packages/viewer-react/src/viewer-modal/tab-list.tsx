import type * as React from "react";

export type TabItem<Id extends string> = { id: Id; label: string; count?: number; hint?: string };

/** Tabs with arrow-key movement; one of them is in the Tab order. */
export function TabList<Id extends string>(props: {
  label: string;
  tabs: ReadonlyArray<TabItem<Id>>;
  active: Id;
  onSelect: (id: Id) => void;
  panelId: string;
  variant?: "small";
}): React.JSX.Element {
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (direction === undefined) return;
    event.preventDefault();
    const index = props.tabs.findIndex((tab) => tab.id === props.active);
    const next = props.tabs[(index + direction + props.tabs.length) % props.tabs.length];
    if (!next) return;
    props.onSelect(next.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next.id}"]`)?.focus();
  };
  return (
    <div className="jl-vm-tabs" data-variant={props.variant} role="tablist" aria-label={props.label} onKeyDown={onKeyDown}>
      {props.tabs.map((tab) => {
        const selected = tab.id === props.active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            className="jl-vm-tab"
            data-tab={tab.id}
            aria-selected={selected}
            aria-controls={props.panelId}
            tabIndex={selected ? 0 : -1}
            data-tip={tab.hint}
            onClick={() => props.onSelect(tab.id)}
          >
            {tab.label}
            {tab.count ? <span className="jl-vm-tab-count jl-vm-num">{tab.count > 999 ? "999+" : tab.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
