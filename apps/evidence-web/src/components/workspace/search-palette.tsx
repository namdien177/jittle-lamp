import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Archive, Moon, Pencil, Search, Sun, UploadCloud } from "lucide-react";
import { useNavigate } from "react-router";

import type { ApiEvidenceSummary } from "../../api";
import { cn } from "../../lib/cn";
import { dayLabel, formatTimeOfDay, searchTermFrom, suggestOptions } from "../../library/library-model";
import { PersonAvatar, RecordingThumbnail } from "../../library/recording-bits";
import { RenameRecordingDialog } from "../../library/recording-dialogs";
import { useAccountProfile, useEvidences, useEvidenceTags, useOrganizationMembers } from "../../queries";
import { useDebounced } from "../../test-cases/editor-support";
import { Kbd } from "../ui/kbd";
import { findDestinations, mainDestinations, settingsGroups, type Destination } from "./navigation";

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

export const searchShortcutLabel = `${isMac ? "⌘" : "Ctrl+"}K`;

const SHOWN_RECORDINGS = 12;

type Entry = {
  key: string;
  label: string;
  detail?: string;
  lead: React.ReactNode;
  run: () => void;
  recording?: ApiEvidenceSummary;
};

type Section = { title: string; entries: Entry[] };

type PaletteProps = {
  isDark: boolean;
  onToggleTheme: () => void;
  /** Left out where nothing can be uploaded. */
  onUpload?: (() => void) | undefined;
  onClose: () => void;
};

/** ⌘K or Ctrl+K, from anywhere in the app. */
export function useSearchShortcut(onToggle: () => void): void {
  const latest = useRef(onToggle);
  useEffect(() => {
    latest.current = onToggle;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

const iconClass = "size-4 text-muted-foreground";

function usePaletteSections(query: string, props: PaletteProps): { sections: Section[]; isSearching: boolean } {
  const navigate = useNavigate();
  const settled = useDebounced(query, 150);
  const term = searchTermFrom(settled);
  const recordings = useEvidences({ search: term, limit: SHOWN_RECORDINGS });
  const account = useAccountProfile();
  const organisation = account.data?.organizations.find((candidate) => candidate.isActive) ?? null;
  const members = useOrganizationMembers(organisation?.id ?? null, { limit: 100 });
  const tags = useEvidenceTags(organisation?.id);

  const go = (to: string) => (): void => {
    void navigate(to);
    props.onClose();
  };
  const pageEntry = (destination: Destination & { section?: string }): Entry => {
    const Icon = destination.icon;
    return { key: destination.to, label: destination.label, ...(destination.section ? { detail: destination.section } : {}), lead: <Icon aria-hidden className={iconClass} />, run: go(destination.to) };
  };

  const people = (members.data?.members ?? []).map((member) => ({ id: member.userId, name: member.displayName?.trim() || member.email?.trim() || member.userId }));
  const names = new Map(people.map((person) => [person.id, person.name]));
  const isTyped = query.trim() !== "";
  const total = recordings.data?.total ?? 0;
  const now = Date.now();

  const recordingEntries: Entry[] = (recordings.data?.evidences ?? []).slice(0, isTyped ? SHOWN_RECORDINGS : 6).map((recording) => ({
    key: recording.id,
    label: recording.title,
    detail: `${names.get(recording.createdBy) ?? "Former member"}, ${dayLabel(recording.createdAt, now)} at ${formatTimeOfDay(recording.createdAt)}`,
    lead: <RecordingThumbnail recording={recording} className="h-7 w-12 rounded" />,
    run: go(`/evidence/${encodeURIComponent(recording.id)}`),
    recording
  }));
  if (isTyped && total > recordingEntries.length) {
    recordingEntries.push({
      key: "all",
      label: `Show all ${total.toLocaleString()} recordings`,
      lead: <Search aria-hidden className={iconClass} />,
      run: go(`/evidence?${new URLSearchParams({ q: query.trim() }).toString()}`)
    });
  }

  const filterEntries: Entry[] = [
    ...suggestOptions(people, query, []).map((person) => ({
      key: `person-${person.id}`,
      label: `Recorded by ${person.name}`,
      lead: <PersonAvatar name={person.name} />,
      run: go(`/evidence?${new URLSearchParams({ people: person.id }).toString()}`)
    })),
    ...suggestOptions(tags.data?.tags ?? [], query, []).map((tag) => ({
      key: `tag-${tag.id}`,
      label: `Tagged ${tag.name}`,
      lead: <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: tag.color }} />,
      run: go(`/evidence?${new URLSearchParams({ tags: tag.id }).toString()}`)
    }))
  ];

  const actions: Entry[] = [
    ...(props.onUpload
      ? [{ key: "upload", label: "Upload a recording", lead: <UploadCloud aria-hidden className={iconClass} />, run: () => { props.onClose(); props.onUpload?.(); } }]
      : []),
    { key: "local", label: "Open a local ZIP", lead: <Archive aria-hidden className={iconClass} />, run: go("/quick-view") },
    {
      key: "theme",
      label: props.isDark ? "Use the light theme" : "Use the dark theme",
      lead: props.isDark ? <Sun aria-hidden className={iconClass} /> : <Moon aria-hidden className={iconClass} />,
      run: () => {
        props.onToggleTheme();
        props.onClose();
      }
    }
  ];

  if (!isTyped) {
    return {
      isSearching: recordings.isPending,
      sections: [
        { title: "Latest recordings", entries: recordingEntries },
        { title: "Go to", entries: [...mainDestinations.map(pageEntry), pageEntry({ to: "/settings", label: "Settings", icon: settingsGroups(null)[0]!.items[0]!.icon })] },
        { title: "Actions", entries: actions }
      ]
    };
  }

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return {
    isSearching: settled !== query || recordings.isPlaceholderData || recordings.isPending,
    sections: [
      { title: "Recordings", entries: recordingEntries },
      { title: "Filter recordings", entries: filterEntries },
      { title: "Go to", entries: findDestinations([{ label: "", items: mainDestinations }, ...settingsGroups(organisation)], query).slice(0, 8).map(pageEntry) },
      { title: "Actions", entries: actions.filter((action) => words.every((word) => action.label.toLowerCase().includes(word))) }
    ].filter((section) => section.entries.length > 0)
  };
}

function EntryRow(props: { id: string; entry: Entry; isActive: boolean; onPoint: () => void; onRename: (recording: ApiEvidenceSummary) => void }): React.JSX.Element {
  const { entry, isActive } = props;
  const { recording } = entry;
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: "nearest" });
  }, [isActive]);
  return (
    <div
      ref={ref}
      id={props.id}
      role="option"
      aria-selected={isActive}
      onPointerMove={props.onPoint}
      onClick={entry.run}
      className={cn("group flex cursor-pointer items-center gap-3 rounded-md px-2.5", recording ? "h-12" : "h-9", isActive && "bg-accent")}
    >
      <span className={cn("grid shrink-0 place-items-center", recording ? "w-12" : "w-5")}>{entry.lead}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{entry.label}</span>
        {recording ? <span className="block truncate text-xs text-muted-foreground">{entry.detail}</span> : null}
      </span>
      {!recording && entry.detail ? <span className="shrink-0 text-xs text-muted-foreground">{entry.detail}</span> : null}
      {recording ? (
        <button
          type="button"
          tabIndex={-1}
          title="Rename (F2)"
          aria-label={`Rename ${recording.title}`}
          onClick={(event) => {
            event.stopPropagation();
            props.onRename(recording);
          }}
          className={cn("grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground", !isActive && "invisible")}
        >
          <Pencil aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function SearchPalette(props: PaletteProps): React.JSX.Element {
  const listId = useId();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [renaming, setRenaming] = useState<ApiEvidenceSummary | null>(null);
  const { sections, isSearching } = usePaletteSections(query, props);
  const entries = useMemo(() => sections.flatMap((section) => section.entries), [sections]);
  const activeIndex = Math.min(active, entries.length - 1);
  const activeEntry = entries[activeIndex];

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + entries.length) % Math.max(1, entries.length));
      return;
    }
    if (event.key === "F2" && activeEntry?.recording) {
      event.preventDefault();
      setRenaming(activeEntry.recording);
      return;
    }
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // What is listed still answers the previous words: let the library search for these.
    if (isSearching && query.trim() !== "") {
      void navigate(`/evidence?${new URLSearchParams({ q: query.trim() }).toString()}`);
      props.onClose();
      return;
    }
    activeEntry?.run();
  };

  return (
    <BaseDialog.Root open onOpenChange={(isOpen) => (isOpen ? undefined : props.onClose())}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-[900] bg-black/30 dark:bg-black/50" />
        <BaseDialog.Viewport className="pointer-events-none fixed inset-0 z-[901] flex items-start justify-center overflow-y-auto p-4 pt-[12vh]">
          <BaseDialog.Popup className="pointer-events-auto flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border-strong bg-popover text-popover-foreground shadow-pop outline-none">
            <BaseDialog.Title className="sr-only">Search</BaseDialog.Title>
            <div className="flex items-center gap-3 border-b border-border px-4">
              <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <input
                autoFocus
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={activeEntry ? `${listId}-${activeIndex}` : undefined}
                aria-autocomplete="list"
                aria-label="Search"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
                placeholder="Search recordings, people and settings, or paste a link"
                className="h-12 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            <div id={listId} role="listbox" aria-label="Results" aria-busy={isSearching} className="jl-scroll max-h-[min(30rem,60vh)] overflow-y-auto p-1.5">
              {entries.length === 0 ? (
                <p className="px-3 py-10 text-center text-sm text-muted-foreground">{isSearching ? "Searching" : `Nothing matches "${query.trim()}"`}</p>
              ) : null}
              {sections.map((section, sectionIndex) => {
                const offset = sections.slice(0, sectionIndex).reduce((count, earlier) => count + earlier.entries.length, 0);
                return (
                  <div key={section.title} role="group" aria-label={section.title} className="pb-1.5">
                    <p className="px-2.5 pb-1 pt-2 text-xs text-muted-foreground">{section.title}</p>
                    {section.entries.map((entry, index) => (
                      <EntryRow key={entry.key} id={`${listId}-${offset + index}`} entry={entry} isActive={offset + index === activeIndex} onPoint={() => setActive(offset + index)} onRename={setRenaming} />
                    ))}
                  </div>
                );
              })}
            </div>
            <footer className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd> move
              </span>
              <span className="inline-flex items-center gap-1">
                <Kbd>Enter</Kbd> open
              </span>
              {activeEntry?.recording ? (
                <span className="inline-flex items-center gap-1">
                  <Kbd>F2</Kbd> rename
                </span>
              ) : null}
              <span className="ml-auto inline-flex items-center gap-1">
                <Kbd>Esc</Kbd> close
              </span>
            </footer>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
        {renaming ? <RenameRecordingDialog recording={renaming} onClose={() => setRenaming(null)} /> : null}
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
