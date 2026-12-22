import React, { useEffect, useRef, useState } from "react";
import { LayoutGrid, List, Search, X } from "lucide-react";

import { Kbd } from "../components/ui/kbd";
import { Hint } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { FilterMenu, type FilterOption } from "./filter-menu";
import { suggestOptions, toggleId } from "./library-model";

export type LibraryLayout = "list" | "grid";

const layouts = [
  { id: "list", label: "List", icon: List },
  { id: "grid", label: "Grid", icon: LayoutGrid }
] as const;

const SEARCH_PAUSE_MS = 200;

/** Keeps what is typed to itself and passes it on once the typing pauses. */
function SearchField(props: { query: string; onSearch: (query: string) => void; inputRef: React.RefObject<HTMLInputElement | null> }): React.JSX.Element {
  const { query } = props;
  const [draft, setDraft] = useState(query);
  const [sent, setSent] = useState(query);
  const [lastQuery, setLastQuery] = useState(query);
  const timer = useRef<number | undefined>(undefined);
  const search = useRef(props.onSearch);

  // The address changed from outside (Clear, Back), not from this field.
  if (query !== lastQuery) {
    setLastQuery(query);
    if (query !== sent) {
      setDraft(query);
      setSent(query);
    }
  }

  useEffect(() => {
    search.current = props.onSearch;
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const change = (value: string): void => {
    setDraft(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        setSent(value);
        search.current(value);
      },
      value === "" ? 0 : SEARCH_PAUSE_MS
    );
  };

  return (
    <div className="relative min-w-48 flex-1 basis-full @2xl:max-w-md @2xl:basis-0">
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={props.inputRef}
        type="search"
        value={draft}
        onChange={(event) => change(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          if (draft) change("");
          else event.currentTarget.blur();
        }}
        placeholder="Search titles, or paste a link"
        aria-label="Search recordings"
        aria-keyshortcuts="/"
        className="h-8 w-full rounded-md border border-border bg-transparent pl-8.5 pr-8 text-sm outline-none transition-colors placeholder:text-muted-foreground hover:border-border-strong focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary [&::-webkit-search-cancel-button]:hidden"
      />
      {draft ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            change("");
            props.inputRef.current?.focus();
          }}
          className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded text-muted-foreground hover:text-foreground"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      ) : (
        <Kbd className="absolute right-2 top-1/2 -translate-y-1/2">/</Kbd>
      )}
    </div>
  );
}

function Suggestions(props: { people: FilterOption[]; tags: FilterOption[]; onPerson: (id: string) => void; onTag: (id: string) => void }): React.JSX.Element | null {
  if (props.people.length + props.tags.length === 0) return null;
  const chip = "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50";
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 pb-2 text-sm md:px-4">
      <span className="mr-1 text-muted-foreground">Filter by</span>
      {props.people.map((person) => (
        <button key={person.id} type="button" className={chip} onClick={() => props.onPerson(person.id)}>
          {person.lead}
          {person.name}
        </button>
      ))}
      {props.tags.map((tag) => (
        <button key={tag.id} type="button" className={chip} onClick={() => props.onTag(tag.id)}>
          {tag.lead}
          {tag.name}
        </button>
      ))}
    </div>
  );
}

export function LibraryToolbar(props: {
  query: string;
  onSearch: (query: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  myId: string | null;
  people: readonly FilterOption[];
  peopleLoading: boolean;
  personIds: readonly string[];
  onPeopleChange: (ids: string[], clearsSearch?: boolean) => void;
  tags: readonly FilterOption[];
  tagsLoading: boolean;
  tagIds: readonly string[];
  onTagsChange: (ids: string[], clearsSearch?: boolean) => void;
  layout: LibraryLayout;
  onLayoutChange: (layout: LibraryLayout) => void;
}): React.JSX.Element {
  const { myId, people, personIds, tags, tagIds } = props;
  const isMine = myId !== null && personIds.length === 1 && personIds[0] === myId;
  const suggestedPeople = suggestOptions(people, props.query, personIds);
  const suggestedTags = suggestOptions(tags, props.query, tagIds);
  const hasSuggestions = suggestedPeople.length + suggestedTags.length > 0;

  return (
    <div className="@container shrink-0">
      <div className={cn("flex flex-wrap items-center gap-2 px-3 py-2 md:px-4", !hasSuggestions && "border-b border-border")}>
        <SearchField query={props.query} onSearch={props.onSearch} inputRef={props.searchRef} />
        {myId ? (
          <button
            type="button"
            aria-pressed={isMine}
            onClick={() => props.onPeopleChange(isMine ? [] : [myId])}
            className={cn(
              "h-8 cursor-pointer rounded-md border border-border px-2.5 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
              isMine && "bg-accent text-foreground"
            )}
          >
            Mine
          </button>
        ) : null}
        <FilterMenu label="Recorded by" noun={["person", "people"]} options={people} selectedIds={isMine ? [] : personIds} onChange={props.onPeopleChange} loading={props.peopleLoading} />
        <FilterMenu label="Tags" noun={["tag", "tags"]} options={tags} selectedIds={tagIds} onChange={props.onTagsChange} loading={props.tagsLoading} />
        <div className="ml-auto flex items-center rounded-md border border-border p-0.5" role="group" aria-label="Layout">
          {layouts.map(({ id, label, icon: Icon }) => (
            <Hint key={id} label={label} side="bottom">
              <button
                type="button"
                aria-label={label}
                aria-pressed={props.layout === id}
                onClick={() => props.onLayoutChange(id)}
                className={cn(
                  "grid h-6.5 w-7 cursor-pointer place-items-center rounded text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
                  props.layout === id && "bg-accent text-foreground"
                )}
              >
                <Icon aria-hidden className="size-4" />
              </button>
            </Hint>
          ))}
        </div>
      </div>
      <Suggestions
        people={suggestedPeople}
        tags={suggestedTags}
        onPerson={(id) => props.onPeopleChange(toggleId(personIds, id), true)}
        onTag={(id) => props.onTagsChange(toggleId(tagIds, id), true)}
      />
    </div>
  );
}
