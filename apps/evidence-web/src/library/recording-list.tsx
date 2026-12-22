import React from "react";
import { Link } from "react-router";

import type { ApiEvidenceSummary } from "../api";
import { Checkbox } from "../components/ui/checkbox";
import { cn } from "../lib/cn";
import { describeContents, formatDuration, formatTimeOfDay, type LibraryLinkState, type RecordingDay } from "./library-model";
import { PeekThumbnail, PersonAvatar, RecordingTags, RecordingThumbnail } from "./recording-bits";
import { RecordingActions, type RecordingAction, type RecordingPermissions } from "./recording-menu";

export type RecordingListProps = {
  days: readonly RecordingDay[];
  linkState: LibraryLinkState;
  selectedIds: ReadonlySet<string>;
  hasSelection: boolean;
  busyId: string | null;
  nameOf: (userId: string) => string;
  permissionsFor: (recording: ApiEvidenceSummary) => RecordingPermissions;
  onOpen: (recording: ApiEvidenceSummary) => void;
  onToggle: (recording: ApiEvidenceSummary, isRange: boolean) => void;
  onToggleDay: (day: RecordingDay) => void;
  onPersonClick: (userId: string) => void;
  onAction: (action: RecordingAction, recording: ApiEvidenceSummary) => void;
};

type ItemProps = Omit<RecordingListProps, "days" | "selectedIds" | "onToggleDay"> & { recording: ApiEvidenceSummary; isSelected: boolean };

/** Marks what J and K move between. */
export const recordingLinkAttribute = "data-recording";

// Hidden until the row is pointed at or focused; always there on touch and once something is ticked.
const revealed = "transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100";

function DayHeading(props: { day: RecordingDay; isAboveCards: boolean; selectedIds: ReadonlySet<string>; onToggle: () => void }): React.JSX.Element {
  const { day } = props;
  const selectedCount = day.recordings.filter((recording) => props.selectedIds.has(recording.id)).length;
  return (
    <div className="group sticky top-0 z-20 flex h-9 items-center gap-3 border-b border-border bg-background px-3 md:px-4">
      <Checkbox
        aria-label={`Select all from ${day.label}`}
        checked={selectedCount === day.recordings.length}
        indeterminate={selectedCount > 0 && selectedCount < day.recordings.length}
        onCheckedChange={props.onToggle}
        className={cn(selectedCount === 0 && revealed, props.isAboveCards && "order-last")}
      />
      <h2 className="text-sm font-medium">{day.label}</h2>
      <span className="text-xs tabular-nums text-muted-foreground">{day.recordings.length}</span>
    </div>
  );
}

function RecordingLink(props: ItemProps & { className: string; children: React.ReactNode }): React.JSX.Element {
  const { recording } = props;
  return (
    <Link
      to={`/evidence/${encodeURIComponent(recording.id)}`}
      state={props.linkState}
      onClick={() => props.onOpen(recording)}
      {...{ [recordingLinkAttribute]: recording.id }}
      // The whole row opens the recording; what else can be clicked in it sits above this.
      className={cn("outline-none after:absolute after:inset-0", props.className)}
    >
      {props.children}
    </Link>
  );
}

function SelectBox(props: ItemProps & { className?: string }): React.JSX.Element {
  const { recording, isSelected, hasSelection } = props;
  const isShiftHeld = React.useRef(false);
  return (
    <span className={cn("relative z-10 grid place-items-center", !hasSelection && revealed, props.className)} onPointerDownCapture={(event) => (isShiftHeld.current = event.shiftKey)}>
      <Checkbox
        aria-label={`Select ${recording.title}`}
        checked={isSelected}
        onCheckedChange={() => {
          props.onToggle(recording, isShiftHeld.current);
          isShiftHeld.current = false;
        }}
      />
    </span>
  );
}

function PendingNote({ recording }: { recording: ApiEvidenceSummary }): React.JSX.Element | null {
  if (recording.status !== "pending") return null;
  return <span className="shrink-0 rounded-sm bg-warning/15 px-1.5 text-xs font-medium text-warning">Uploading</span>;
}

function RecordingRow(props: ItemProps): React.JSX.Element {
  const { recording, isSelected } = props;
  const person = props.nameOf(recording.createdBy);
  const time = formatTimeOfDay(recording.createdAt);
  return (
    <li
      data-selected={isSelected ? "true" : undefined}
      className="group relative flex h-14 items-center gap-3 border-b border-border/70 px-3 transition-colors duration-75 hover:bg-muted/70 has-[[data-recording]:focus-visible]:bg-muted has-[[data-recording]:focus-visible]:shadow-[inset_2px_0_0_var(--primary)] data-[selected]:bg-primary/8 md:px-4"
    >
      <SelectBox {...props} />
      <RecordingLink {...props} className="flex min-w-0 flex-1 items-center gap-3">
        <PeekThumbnail recording={recording} className="relative z-10 h-9 w-16" />
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">{recording.title}</span>
            <PendingNote recording={recording} />
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            <span className="@3xl:hidden">{`${person}, ${time}`}</span>
            <span className="hidden @3xl:inline">{describeContents(recording)}</span>
          </span>
        </span>
      </RecordingLink>
      <span className="hidden shrink-0 @2xl:flex">
        <RecordingTags tags={recording.tags} />
      </span>
      <button
        type="button"
        onClick={() => props.onPersonClick(recording.createdBy)}
        title={`Show only recordings by ${person}`}
        className="relative z-10 hidden w-36 shrink-0 cursor-pointer items-center gap-2 rounded-md py-1 text-left text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 @3xl:flex"
      >
        <PersonAvatar name={person} />
        <span className="truncate">{person}</span>
      </button>
      <span className="hidden w-12 shrink-0 text-right text-sm tabular-nums text-muted-foreground @xl:block">
        {recording.durationMs === null ? null : formatDuration(recording.durationMs)}
      </span>
      <time dateTime={new Date(recording.createdAt).toISOString()} title={new Date(recording.createdAt).toLocaleString()} className="hidden w-20 shrink-0 text-right text-sm tabular-nums text-muted-foreground @3xl:block">
        {time}
      </time>
      <RecordingActions
        recording={recording}
        permissions={props.permissionsFor(recording)}
        busy={props.busyId === recording.id}
        onAction={props.onAction}
        className={cn("relative z-10", props.busyId !== recording.id && "transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-popup-open]]:opacity-100")}
      />
    </li>
  );
}

function RecordingCard(props: ItemProps): React.JSX.Element {
  const { recording, isSelected } = props;
  return (
    <li data-selected={isSelected ? "true" : undefined} className="group relative min-w-0">
      <span className="relative block">
        <RecordingThumbnail
          recording={recording}
          className="w-full rounded-lg transition-shadow duration-150 group-hover:ring-border-strong group-has-[[data-recording]:focus-visible]:ring-2 group-has-[[data-recording]:focus-visible]:ring-primary group-data-[selected]:ring-2 group-data-[selected]:ring-primary"
        />
        <SelectBox {...props} className="absolute left-2 top-2 size-6 rounded-md bg-background/95 shadow-soft" />
        {recording.durationMs === null ? null : (
          <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 text-xs font-medium tabular-nums text-white">{formatDuration(recording.durationMs)}</span>
        )}
      </span>
      <RecordingLink {...props} className="block pt-2">
        <span className="line-clamp-2 text-sm font-medium text-foreground" title={recording.title}>
          {recording.title}
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate">{`${props.nameOf(recording.createdBy)}, ${formatTimeOfDay(recording.createdAt)}`}</span>
          <PendingNote recording={recording} />
        </span>
      </RecordingLink>
      <RecordingActions
        recording={recording}
        permissions={props.permissionsFor(recording)}
        busy={props.busyId === recording.id}
        onAction={props.onAction}
        className="absolute right-2 top-2 z-10 rounded-md bg-background/95 shadow-soft transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-popup-open]]:opacity-100"
      />
      {recording.tags.length > 0 ? (
        <div className="pt-1.5">
          <RecordingTags tags={recording.tags} />
        </div>
      ) : null}
    </li>
  );
}

export function RecordingList(props: RecordingListProps & { layout: "list" | "grid" }): React.JSX.Element {
  const { days, layout, selectedIds, onToggleDay, ...itemProps } = props;
  const Item = layout === "grid" ? RecordingCard : RecordingRow;
  return (
    <>
      {days.map((day) => (
        <section key={day.key} aria-label={day.label}>
          <DayHeading day={day} isAboveCards={layout === "grid"} selectedIds={selectedIds} onToggle={() => onToggleDay(day)} />
          <ul className={cn(layout === "grid" && "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-4 gap-y-6 p-3 md:p-4")}>
            {day.recordings.map((recording) => (
              <Item key={recording.id} {...itemProps} recording={recording} isSelected={selectedIds.has(recording.id)} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
