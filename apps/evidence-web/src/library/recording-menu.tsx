import React from "react";
import { ArrowRightLeft, Copy, Download, Link2, MoreHorizontal, Pencil, Share2, Tag, Trash2 } from "lucide-react";

import type { ApiEvidenceSummary } from "../api";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/cn";

export type RecordingAction = "share" | "copy-link" | "rename" | "tags" | "copy" | "transfer" | "download" | "delete";

export type RecordingPermissions = { canTransfer: boolean; canDelete: boolean };

const iconButton =
  "inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[popup-open]:bg-accent data-[popup-open]:text-foreground";

/** Share and the menu of everything else that can be done to one recording. */
export function RecordingActions(props: {
  recording: ApiEvidenceSummary;
  permissions: RecordingPermissions;
  busy: boolean;
  onAction: (action: RecordingAction, recording: ApiEvidenceSummary) => void;
  className?: string;
}): React.JSX.Element {
  const { recording, permissions, busy } = props;
  const run = (action: RecordingAction) => (): void => props.onAction(action, recording);
  return (
    <span className={cn("flex items-center", props.className)}>
      <button type="button" className={iconButton} aria-label={`Copy link to ${recording.title}`} title="Copy link" onClick={run("copy-link")}>
        <Link2 aria-hidden className="size-4" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" className={iconButton} aria-label={`More for ${recording.title}`} disabled={busy} />}>
          {busy ? <Spinner /> : <MoreHorizontal aria-hidden className="size-4" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={run("share")}>
            <Share2 aria-hidden /> Share
          </DropdownMenuItem>
          <DropdownMenuItem onClick={run("download")}>
            <Download aria-hidden /> Download ZIP
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={run("rename")}>
            <Pencil aria-hidden /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onClick={run("tags")}>
            <Tag aria-hidden /> Edit tags
          </DropdownMenuItem>
          <DropdownMenuItem onClick={run("copy")}>
            <Copy aria-hidden /> Copy to another organisation
          </DropdownMenuItem>
          {permissions.canTransfer ? (
            <DropdownMenuItem onClick={run("transfer")}>
              <ArrowRightLeft aria-hidden /> Move to another organisation
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={!permissions.canDelete} onClick={run("delete")}>
            <Trash2 aria-hidden /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
