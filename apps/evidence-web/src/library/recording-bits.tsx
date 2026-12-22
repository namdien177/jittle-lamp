import React from "react";
import { Video } from "lucide-react";

import type { ApiEvidenceSummary, ApiEvidenceTag } from "../api";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/cn";

// The small parts every list of recordings shares.

function thumbnailUrl(recording: ApiEvidenceSummary): string | null {
  if (!recording.thumbnailBase64 || !recording.thumbnailMimeType) return null;
  return `data:${recording.thumbnailMimeType};base64,${recording.thumbnailBase64}`;
}

export function RecordingThumbnail(props: { recording: ApiEvidenceSummary; className?: string }): React.JSX.Element {
  const src = thumbnailUrl(props.recording);
  return (
    <span className={cn("grid aspect-video shrink-0 place-items-center overflow-hidden rounded-[5px] bg-muted text-muted-foreground ring-1 ring-inset ring-border", props.className)}>
      {src ? <img src={src} alt="" loading="lazy" className="size-full object-cover" /> : <Video className="size-4" aria-hidden />}
    </span>
  );
}

/** A thumbnail that shows itself larger on hover, to tell similar recordings apart. */
export function PeekThumbnail(props: { recording: ApiEvidenceSummary; className?: string }): React.JSX.Element {
  const src = thumbnailUrl(props.recording);
  if (!src) return <RecordingThumbnail {...props} />;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="shrink-0" />} tabIndex={-1}>
        <RecordingThumbnail {...props} />
      </TooltipTrigger>
      <TooltipContent side="right" align="start" sideOffset={10} className="overflow-hidden p-1">
        <img src={src} alt="" className="aspect-video w-80 rounded-sm object-cover" />
      </TooltipContent>
    </Tooltip>
  );
}

export function initialsOf(name: string): string {
  const letters = name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part.charAt(0).toUpperCase());
  return letters.join("") || "?";
}

export function PersonAvatar(props: { name: string; className?: string }): React.JSX.Element {
  return (
    <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full bg-accent text-2xs font-medium text-muted-foreground", props.className)}>
      {initialsOf(props.name)}
    </span>
  );
}

export function RecordingTag(props: { tag: ApiEvidenceTag; className?: string }): React.JSX.Element {
  return (
    <span className={cn("inline-flex max-w-32 items-center gap-1.5 rounded-full border border-border px-2 py-px text-xs text-foreground", props.className)}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: props.tag.color }} />
      <span className="truncate">{props.tag.name}</span>
    </span>
  );
}

const SHOWN_TAGS = 2;

export function RecordingTags(props: { tags: readonly ApiEvidenceTag[] }): React.JSX.Element | null {
  const hidden = props.tags.slice(SHOWN_TAGS);
  if (props.tags.length === 0) return null;
  return (
    <span className="flex min-w-0 items-center gap-1">
      {props.tags.slice(0, SHOWN_TAGS).map((tag) => (
        <RecordingTag key={tag.id} tag={tag} />
      ))}
      {hidden.length > 0 ? (
        <span className="text-xs text-muted-foreground" title={hidden.map((tag) => tag.name).join(", ")}>
          +{hidden.length}
        </span>
      ) : null}
    </span>
  );
}
