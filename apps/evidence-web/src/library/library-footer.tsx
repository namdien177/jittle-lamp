import React from "react";
import { ChevronLeft, ChevronRight, Download, Trash2 } from "lucide-react";

import { Button } from "../components/ui/button";
import { Kbd } from "../components/ui/kbd";

const barClass = "flex h-11 shrink-0 items-center gap-3 border-t border-border px-3 text-sm md:px-4";

/** What can be done to the ticked recordings; takes the footer's place so nothing moves. */
export function SelectionBar(props: {
  count: number;
  lockedCount: number;
  isDownloading: boolean;
  isDeleting: boolean;
  onDownload: () => void;
  onDelete: () => void;
  onClear: () => void;
}): React.JSX.Element {
  const isBusy = props.isDownloading || props.isDeleting;
  return (
    <div className={barClass} role="toolbar" aria-label="Selected recordings">
      <span className="font-medium tabular-nums">{props.count} selected</span>
      <Button size="sm" variant="ghost" onClick={props.onClear} disabled={isBusy}>
        Clear <Kbd>Esc</Kbd>
      </Button>
      <span className="ml-auto flex items-center gap-2">
        {props.lockedCount > 0 ? <span className="hidden text-muted-foreground sm:inline">{`${props.lockedCount} recorded by someone else, so you can't delete these`}</span> : null}
        <Button size="sm" variant="outline" onClick={props.onDownload} disabled={isBusy}>
          <Download aria-hidden />
          {props.isDownloading ? "Downloading" : "Download"}
        </Button>
        <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={props.onDelete} disabled={isBusy || props.lockedCount > 0}>
          <Trash2 aria-hidden />
          Delete
        </Button>
      </span>
    </div>
  );
}

function PageJump(props: { page: number; pages: number; onPage: (page: number) => void }): React.JSX.Element {
  const go = (input: HTMLInputElement): void => {
    const page = Math.min(props.pages, Math.max(1, Math.trunc(Number(input.value)) || props.page));
    input.value = String(page);
    if (page !== props.page) props.onPage(page);
  };
  return (
    <label className="flex items-center gap-1.5 text-muted-foreground">
      Page
      <input
        key={props.page}
        type="text"
        inputMode="numeric"
        aria-label="Page"
        defaultValue={props.page}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => go(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter") go(event.currentTarget);
        }}
        className="h-7 w-12 rounded-md border border-border bg-transparent text-center text-sm tabular-nums text-foreground outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary"
      />
      of {props.pages.toLocaleString()}
    </label>
  );
}

function KeyHint(props: { keys: readonly string[]; children: string }): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-1">
      {props.keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
      {props.children}
    </span>
  );
}

export function LibraryFooter(props: { summary: string; page: number; pages: number; onPage: (page: number) => void }): React.JSX.Element {
  const { page, pages, onPage } = props;
  return (
    <footer className={barClass}>
      <span className="tabular-nums text-muted-foreground" role="status">
        {props.summary}
      </span>
      <span className="ml-auto hidden items-center gap-4 text-xs text-muted-foreground lg:flex [@media(pointer:coarse)]:hidden">
        <KeyHint keys={["J", "K"]}>move</KeyHint>
        <KeyHint keys={["Enter"]}>open</KeyHint>
        <KeyHint keys={["X"]}>select</KeyHint>
      </span>
      {pages > 1 ? (
        <nav aria-label="Pages" className="ml-auto flex items-center gap-1 lg:ml-3">
          <PageJump page={page} pages={pages} onPage={onPage} />
          <Button size="icon-sm" variant="ghost" aria-label="Previous page" className="ml-1" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft aria-hidden className="size-4" />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </nav>
      ) : null}
    </footer>
  );
}
