import React from "react";
import { createPortal } from "react-dom";

import { cn } from "../lib/cn";

// The workspace shell owns one header bar per view (sidebar toggle, breadcrumb, actions), like
// Linear. Pages describe their title and actions with <PageHeader>; it renders into that bar.

type PageHeaderSlots = { title: HTMLElement | null; actions: HTMLElement | null };

const PageHeaderSlotContext = React.createContext<PageHeaderSlots>({ title: null, actions: null });

export function PageHeaderSlotProvider(props: { slots: PageHeaderSlots; children: React.ReactNode }): React.JSX.Element {
  return <PageHeaderSlotContext.Provider value={props.slots}>{props.children}</PageHeaderSlotContext.Provider>;
}

export function PageHeader(props: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}): React.JSX.Element | null {
  const slots = React.useContext(PageHeaderSlotContext);
  // Still the page's h1, just sized to sit in the header bar.
  const title = <h1 className="truncate text-sm font-medium leading-normal tracking-normal text-foreground">{props.title}</h1>;
  const actions = props.actions ? <div className="flex items-center gap-1.5">{props.actions}</div> : null;

  // Outside the workspace shell (public pages) the header renders inline.
  if (!slots.title) {
    return (
      <header className={cn("mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between", props.className)}>
        <div className="min-w-0 space-y-1">
          <h1>{props.title}</h1>
          {props.description ? <p className="max-w-2xl text-sm text-muted-foreground">{props.description}</p> : null}
        </div>
        {actions}
      </header>
    );
  }

  return (
    <>
      {createPortal(title, slots.title)}
      {actions && slots.actions ? createPortal(actions, slots.actions) : null}
      {props.description ? <p className={cn("mb-5 max-w-2xl text-sm text-muted-foreground", props.className)}>{props.description}</p> : null}
    </>
  );
}

export function PageBody(props: { children: React.ReactNode; className?: string }): React.JSX.Element {
  return <div className={cn("flex w-full flex-1 flex-col gap-4", props.className)}>{props.children}</div>;
}

/** The pages of the settings: one readable column. The sidebar lists the pages. */
export function SettingsLayout(props: { children: React.ReactNode }): React.JSX.Element {
  return <div className="mx-auto w-full max-w-4xl pb-10">{props.children}</div>;
}

/** Sections of one page, well apart. */
export function SettingsSections(props: { children: React.ReactNode; className?: string }): React.JSX.Element {
  return <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-10", props.className)}>{props.children}</div>;
}

/** A heading with one bordered group under it. */
export function SettingsSection(props: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string | undefined;
  bodyClassName?: string | undefined;
}): React.JSX.Element {
  return (
    <section className={cn("min-w-0", props.className)}>
      <header className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80 space-y-1">
          <h2 className="text-base font-semibold tracking-normal">{props.title}</h2>
          {props.description ? <p className="max-w-2xl text-sm text-muted-foreground">{props.description}</p> : null}
        </div>
        {props.actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{props.actions}</div> : null}
      </header>
      <div className={cn("overflow-hidden rounded-lg border border-border bg-card p-4 [&_[data-slot=empty]]:border-0", props.bodyClassName)}>{props.children}</div>
    </section>
  );
}
