import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Archive, RefreshCw, Video } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router";

import type { ApiEvidenceSummary, FetchToken } from "../api";
import { useAuth } from "../auth";
import { PageHeader } from "../components/page";
import { Button, buttonVariants } from "../components/ui/button";
import { ConfirmDialog } from "../components/ui/dialog";
import { EmptyState } from "../components/ui/empty";
import { Skeleton } from "../components/ui/skeleton";
import { Hint } from "../components/ui/tooltip";
import { UploadEvidenceButton } from "../components/upload-evidence-button";
import { isReadOnlyOrganisation } from "../components/workspace/workspace-shell";
import { downloadEvidenceAsZip } from "../download-evidence";
import { cn } from "../lib/cn";
import { LibraryFooter, SelectionBar } from "../library/library-footer";
import {
  describePage,
  groupByDay,
  idsBetween,
  libraryPageSize,
  pageCount,
  readList,
  readPage,
  searchTermFrom,
  toggleId,
  type RecordingDay
} from "../library/library-model";
import { LibraryToolbar, type LibraryLayout } from "../library/library-toolbar";
import { PersonAvatar } from "../library/recording-bits";
import { RecordingOrganisationDialog, RecordingTagsDialog, RenameRecordingDialog } from "../library/recording-dialogs";
import { recordingLinkAttribute, RecordingList } from "../library/recording-list";
import type { RecordingAction } from "../library/recording-menu";
import { useListKeys } from "../library/use-list-keys";
import { useAccountProfile, useBulkDeleteEvidences, useDeleteEvidence, useEvidences, useEvidenceTags, useOrganizationMembers } from "../queries";
import { ShareDialog } from "../share-dialog";
import { useToast } from "../toast";
import { copyToClipboard } from "../utils";

type OpenDialog = { type: "share" | "rename" | "tags" | "copy" | "transfer" | "delete"; recording: ApiEvidenceSummary } | { type: "delete-selected" };

// Where each visit to the list was left, so Back returns to the same recording.
const places = new Map<string, { scrollTop: number; recordingId: string }>();

const managerRoles = new Set(["owner", "admin", "moderator"]);

function reasonOf(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

function ListSkeleton({ layout }: { layout: LibraryLayout }): React.JSX.Element {
  const isGrid = layout === "grid";
  return (
    <div aria-hidden className={cn("p-3 md:p-4", isGrid ? "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4" : "grid gap-5")}>
      {Array.from({ length: isGrid ? 8 : 9 }, (_, index) => (
        <Skeleton key={index} className={isGrid ? "aspect-video w-full rounded-lg" : "h-9 w-full"} />
      ))}
    </div>
  );
}

function NoRecordings(props: { isFiltered: boolean; onClear: () => void }): React.JSX.Element {
  if (props.isFiltered) {
    return (
      <EmptyState
        className="m-4 border-0 py-20"
        title="No recordings match"
        description="Search looks at titles and ids. Try fewer words, or clear the filters."
        action={
          <Button variant="outline" size="sm" onClick={props.onClear}>
            Clear search and filters
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      className="m-4 border-0 py-20"
      icon={<Video aria-hidden />}
      title="No recordings yet"
      description="Record with the browser extension or the Mac app, or upload a ZIP, MP4, WebM or WebP file."
      action={<UploadEvidenceButton label="Upload a file" />}
    />
  );
}

export function EvidenceLibraryPage(): React.JSX.Element {
  const auth = useAuth();
  const toast = useToast();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const account = useAccountProfile();
  const activeOrg = account.data?.organizations.find((organization) => organization.isActive);
  const myId = account.data?.localUserId ?? account.data?.userId ?? null;

  const query = params.get("q") ?? "";
  const personIds = useMemo(() => readList(params, "people"), [params]);
  const tagIds = useMemo(() => readList(params, "tags"), [params]);
  const page = readPage(params);
  const layout: LibraryLayout = params.get("view") === "grid" ? "grid" : "list";
  const isFiltered = query !== "" || personIds.length > 0 || tagIds.length > 0;

  const list = useEvidences({ createdBy: personIds, tagIds, search: searchTermFrom(query), page, limit: libraryPageSize });
  const membersQuery = useOrganizationMembers(activeOrg?.id ?? null, { limit: 100 });
  const tagsQuery = useEvidenceTags(activeOrg?.id);
  const deleteOne = useDeleteEvidence();
  const deleteMany = useBulkDeleteEvidences();

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [lastToggledId, setLastToggledId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [isDownloadingMany, setDownloadingMany] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const recordings = useMemo(() => list.data?.evidences ?? [], [list.data]);
  const total = list.data?.total ?? 0;
  const recordingIds = useMemo(() => recordings.map((recording) => recording.id), [recordings]);
  const days = useMemo(() => groupByDay(recordings, Date.now()), [recordings]);
  const linkState = useMemo(() => ({ fromLibrary: true as const, recordingIds }), [recordingIds]);
  // Ticks on recordings that left the page (deleted, another page) stop counting.
  const selected = useMemo(() => recordings.filter((recording) => selectedIds.has(recording.id)), [recordings, selectedIds]);

  const names = useMemo(() => {
    const members = membersQuery.data?.members ?? [];
    return new Map(members.map((member) => [member.userId, member.displayName?.trim() || member.email?.trim() || member.userId]));
  }, [membersQuery.data]);
  const people = useMemo(
    () => Array.from(names, ([id, name]) => ({ id, name, lead: <PersonAvatar name={name} />, ...(id === myId ? { note: "you" } : {}) })),
    [names, myId]
  );
  const tags = tagsQuery.data?.tags ?? [];
  const tagOptions = tags.map((tag) => ({ id: tag.id, name: tag.name, lead: <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} /> }));

  const nameOf = (userId: string): string => names.get(userId) ?? "Former member";
  const isMine = (recording: ApiEvidenceSummary): boolean => myId !== null && recording.createdBy === myId;
  const canDelete = (recording: ApiEvidenceSummary): boolean => isMine(recording) || managerRoles.has(activeOrg?.role ?? "");
  const getToken: FetchToken = () => auth.getToken();

  // Runs once the rows are there: back to the recording that was opened from here.
  const hasRows = recordings.length > 0;
  useLayoutEffect(() => {
    const place = places.get(location.key);
    if (!hasRows || !place || !scrollRef.current) return;
    places.delete(location.key);
    scrollRef.current.scrollTop = place.scrollTop;
    scrollRef.current.querySelector<HTMLElement>(`[${recordingLinkAttribute}="${CSS.escape(place.recordingId)}"]`)?.focus({ preventScroll: true });
  }, [hasRows, location.key]);

  const changeParams = (changes: Readonly<Record<string, string>>): void => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        // Any other list starts at its first page.
        next.delete("page");
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true }
    );
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const toggle = (recordingId: string, isRange: boolean): void => {
    const ids = isRange ? idsBetween(recordingIds, lastToggledId, recordingId) : [recordingId];
    const isAdding = !selectedIds.has(recordingId);
    setLastToggledId(recordingId);
    setSelectedIds((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (isAdding) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const toggleDay = (day: RecordingDay): void => {
    const isAdding = day.recordings.some((recording) => !selectedIds.has(recording.id));
    setSelectedIds((previous) => {
      const next = new Set(previous);
      for (const recording of day.recordings) {
        if (isAdding) next.add(recording.id);
        else next.delete(recording.id);
      }
      return next;
    });
  };

  const clearSelection = (): void => setSelectedIds(new Set());

  useListKeys({ listRef: scrollRef, onToggle: toggle, onSearch: () => searchRef.current?.focus(), onClearSelection: clearSelection });

  const download = (recording: ApiEvidenceSummary): Promise<{ hasAllFiles: boolean }> =>
    downloadEvidenceAsZip({ getToken, evidenceId: recording.id, orgId: recording.orgId, title: recording.title });

  const downloadOne = async (recording: ApiEvidenceSummary): Promise<void> => {
    setDownloadingId(recording.id);
    try {
      const { hasAllFiles } = await download(recording);
      if (hasAllFiles) toast.success("Downloaded", `${recording.title} is in your downloads folder.`);
      if (!hasAllFiles) toast.error("Downloaded without the voice", `The voice of ${recording.title} could not be loaded.`);
    } catch (error) {
      toast.error("Could not download the recording", reasonOf(error));
    } finally {
      setDownloadingId(null);
    }
  };

  const downloadSelected = async (): Promise<void> => {
    setDownloadingMany(true);
    try {
      let withoutVoice = 0;
      for (const recording of selected) {
        const { hasAllFiles } = await download(recording);
        if (!hasAllFiles) withoutVoice += 1;
      }
      toast.success("Downloaded", `${selected.length} ZIP files are in your downloads folder.`);
      if (withoutVoice > 0) toast.error("Some voices are missing", `${withoutVoice} of the ZIP files are without their voice, because it could not be loaded.`);
    } catch (error) {
      toast.error("Could not download every recording", reasonOf(error));
    } finally {
      setDownloadingMany(false);
    }
  };

  const copyLink = async (recording: ApiEvidenceSummary): Promise<void> => {
    const search = new URLSearchParams({ orgId: recording.orgId });
    await copyToClipboard(`${window.location.origin}/evidence/${encodeURIComponent(recording.id)}?${search.toString()}`);
    toast.success("Link copied", "It opens for members of your organisation.");
  };

  const act = (action: RecordingAction, recording: ApiEvidenceSummary): void => {
    if (action === "copy-link") {
      void copyLink(recording);
      return;
    }
    if (action === "download") {
      void downloadOne(recording);
      return;
    }
    setDialog({ type: action, recording });
  };

  const closeDialog = (): void => setDialog(null);
  const afterDelete = (): void => {
    toast.success("Moved to the bin", "It is deleted for good after 30 days.");
    clearSelection();
    closeDialog();
  };
  const onDeleteError = (error: unknown): void => {
    toast.error("Could not delete", reasonOf(error));
  };
  const confirmDelete = (recording: ApiEvidenceSummary): void => deleteOne.mutate(recording.id, { onSuccess: afterDelete, onError: onDeleteError });
  const confirmDeleteSelected = (): void =>
    deleteMany.mutate(
      selected.map((recording) => recording.id),
      { onSuccess: afterDelete, onError: onDeleteError }
    );
  const selectedOthers = selected.filter((recording) => !isMine(recording)).length;

  return (
    <div className="flex min-h-0 flex-col">
      <PageHeader
        title="Recordings"
        actions={
          <>
            <Hint label="Refresh" side="bottom">
              <Button variant="ghost" size="icon-sm" aria-label="Refresh" onClick={() => void list.refetch()} disabled={list.isFetching}>
                <RefreshCw aria-hidden className={cn(list.isFetching && "animate-spin")} />
              </Button>
            </Hint>
            <Link to="/quick-view" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "hidden sm:inline-flex")}>
              <Archive aria-hidden /> Open a local ZIP
            </Link>
            {isReadOnlyOrganisation(activeOrg) ? null : <UploadEvidenceButton label="Upload" />}
          </>
        }
      />
      <LibraryToolbar
        query={query}
        onSearch={(next) => changeParams({ q: next })}
        searchRef={searchRef}
        myId={myId}
        people={people}
        peopleLoading={membersQuery.isPending}
        personIds={personIds}
        onPeopleChange={(ids, clearsSearch) => changeParams({ people: ids.join(","), ...(clearsSearch ? { q: "" } : {}) })}
        tags={tagOptions}
        tagsLoading={tagsQuery.isPending}
        tagIds={tagIds}
        onTagsChange={(ids, clearsSearch) => changeParams({ tags: ids.join(","), ...(clearsSearch ? { q: "" } : {}) })}
        layout={layout}
        onLayoutChange={(next) => changeParams({ view: next === "grid" ? "grid" : "", page: page > 1 ? String(page) : "" })}
      />

      {list.error ? (
        <p role="alert" className="shrink-0 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {reasonOf(list.error) ?? "The recordings could not be loaded."}
        </p>
      ) : null}

      <div ref={scrollRef} aria-busy={list.isFetching} className={cn("jl-scroll @container min-h-0 flex-1 overflow-y-auto transition-opacity duration-150", list.isPlaceholderData && "opacity-60")}>
        {list.isPending ? <ListSkeleton layout={layout} /> : null}
        {list.isSuccess && recordings.length === 0 ? <NoRecordings isFiltered={isFiltered || page > 1} onClear={() => changeParams({ q: "", people: "", tags: "" })} /> : null}
        <RecordingList
          layout={layout}
          days={days}
          linkState={linkState}
          selectedIds={selectedIds}
          hasSelection={selected.length > 0}
          busyId={downloadingId}
          nameOf={nameOf}
          permissionsFor={(recording) => ({ canTransfer: isMine(recording), canDelete: canDelete(recording) })}
          onOpen={(recording) => places.set(location.key, { scrollTop: scrollRef.current?.scrollTop ?? 0, recordingId: recording.id })}
          onToggle={(recording, isRange) => toggle(recording.id, isRange)}
          onToggleDay={toggleDay}
          onPersonClick={(userId) => changeParams({ people: toggleId(personIds, userId).join(",") })}
          onAction={act}
        />
      </div>

      {selected.length > 0 ? (
        <SelectionBar
          count={selected.length}
          lockedCount={selected.filter((recording) => !canDelete(recording)).length}
          isDownloading={isDownloadingMany}
          isDeleting={deleteMany.isPending}
          onDownload={() => void downloadSelected()}
          onDelete={() => setDialog({ type: "delete-selected" })}
          onClear={clearSelection}
        />
      ) : (
        <LibraryFooter
          summary={list.isPending ? "Loading recordings" : describePage(page, recordings.length, total)}
          page={page}
          pages={pageCount(total)}
          onPage={(next) => changeParams({ page: next > 1 ? String(next) : "" })}
        />
      )}

      {dialog?.type === "share" ? <ShareDialog evidence={dialog.recording} onClose={closeDialog} /> : null}
      {dialog?.type === "rename" ? <RenameRecordingDialog recording={dialog.recording} onClose={closeDialog} /> : null}
      {dialog?.type === "tags" ? <RecordingTagsDialog recording={dialog.recording} tags={tags} loading={tagsQuery.isPending} onClose={closeDialog} /> : null}
      {dialog?.type === "copy" || dialog?.type === "transfer" ? (
        <RecordingOrganisationDialog recording={dialog.recording} action={dialog.type} organizations={account.data?.organizations ?? []} onClose={closeDialog} />
      ) : null}
      {dialog?.type === "delete" ? (
        <ConfirmDialog
          open
          title="Delete this recording?"
          description={`"${dialog.recording.title}"${isMine(dialog.recording) ? "" : `, recorded by ${nameOf(dialog.recording.createdBy)},`} moves to the bin and is deleted for good after 30 days.`}
          confirmLabel="Move to bin"
          destructive
          busy={deleteOne.isPending}
          onConfirm={() => confirmDelete(dialog.recording)}
          onCancel={closeDialog}
        />
      ) : null}
      {dialog?.type === "delete-selected" ? (
        <ConfirmDialog
          open
          title={`Delete ${selected.length} ${selected.length === 1 ? "recording" : "recordings"}?`}
          description={`They move to the bin and are deleted for good after 30 days.${selectedOthers > 0 ? ` ${selectedOthers} of them ${selectedOthers === 1 ? "was" : "were"} recorded by other people.` : ""}`}
          confirmLabel="Move to bin"
          destructive
          busy={deleteMany.isPending}
          onConfirm={confirmDeleteSelected}
          onCancel={closeDialog}
        />
      ) : null}
    </div>
  );
}
