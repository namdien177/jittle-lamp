import React from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, X } from "lucide-react";

import { cn } from "../lib/cn";
import { describeFilter, type NamedOption } from "./library-model";

export type FilterOption = NamedOption & { lead: React.ReactNode; note?: string };

const buttonClass =
  "inline-flex h-8 max-w-52 cursor-pointer items-center gap-1.5 border border-border text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[popup-open]:bg-accent data-[popup-open]:text-foreground";

/** A filter that names what it is set to, with a list to search and tick. */
export function FilterMenu(props: {
  label: string;
  noun: [one: string, many: string];
  options: readonly FilterOption[];
  selectedIds: readonly string[];
  onChange: (ids: string[]) => void;
  loading: boolean;
}): React.JSX.Element {
  const { label, options, selectedIds } = props;
  const selected = options.filter((option) => selectedIds.includes(option.id));
  const isActive = selectedIds.length > 0;
  const text = describeFilter(label, props.noun, selected, selectedIds.length);
  const [only] = selected;

  return (
    <Combobox.Root
      multiple
      items={options}
      value={selected}
      onValueChange={(next: FilterOption[]) => props.onChange(next.map((option) => option.id))}
      itemToStringLabel={(option: FilterOption) => option.name}
      isItemEqualToValue={(a: FilterOption, b: FilterOption) => a.id === b.id}
    >
      <span className="inline-flex min-w-0 shrink-0">
        <Combobox.Trigger
          aria-label={isActive ? `${label}: ${text}` : label}
          className={cn(buttonClass, "rounded-md px-2.5", isActive && "rounded-r-none border-r-0 bg-accent pr-1.5 text-foreground")}
        >
          {isActive && selectedIds.length === 1 ? only?.lead : null}
          <span className="truncate">{text}</span>
          {isActive ? null : <ChevronDown aria-hidden className="size-3.5 shrink-0 opacity-70" />}
        </Combobox.Trigger>
        {isActive ? (
          <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => props.onChange([])} className={cn(buttonClass, "rounded-r-md border-l-0 bg-accent px-1.5")}>
            <X aria-hidden className="size-3.5" />
          </button>
        ) : null}
      </span>
      <Combobox.Portal>
        <Combobox.Positioner align="start" sideOffset={4} className="z-[960] outline-none">
          <Combobox.Popup
            aria-label={label}
            className="w-64 origin-[var(--transform-origin)] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-pop outline-none transition-[opacity,transform] duration-150 ease-[cubic-bezier(.23,1,.32,1)] data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0"
          >
            <Combobox.Input placeholder={`Find ${props.noun[1]}`} className="h-9 w-full border-b border-border bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground" />
            <Combobox.Empty>
              <p className="px-3 py-4 text-sm text-muted-foreground">{props.loading ? "Loading" : `No ${props.noun[1]} found`}</p>
            </Combobox.Empty>
            <Combobox.List className="jl-scroll max-h-[min(20rem,calc(var(--available-height)-3rem))] overflow-y-auto overscroll-contain p-1 empty:p-0">
              {(option: FilterOption) => (
                <Combobox.Item key={option.id} value={option} className="flex h-8 cursor-default select-none items-center gap-2 rounded-md px-2 text-sm outline-none data-[highlighted]:bg-accent">
                  {option.lead}
                  <span className="min-w-0 flex-1 truncate">
                    {option.name}
                    {option.note ? <span className="ml-1.5 text-muted-foreground">{option.note}</span> : null}
                  </span>
                  <Combobox.ItemIndicator>
                    <Check aria-hidden className="size-4 text-primary" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
