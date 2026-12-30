import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download } from "lucide-react";
import {
  buildTinyAsrContextBias,
  findActiveIndex,
  formatClock,
  getStepAnnotations,
  selectRowRange,
  toWebVtt,
  type ActionMergeGroup,
  type ArchiveVoice,
  type NetworkSubtype,
  type SessionArchive,
  type TimelineItem
} from "@jittle-lamp/shared";
import {
  buildReproSteps,
  createMergeGroup,
  deriveGapMarkers,
  deriveProblems,
  deriveTimeline,
  deriveTimelineLaneMarks,
  getContiguousMergeableSelection,
  problemsToVisit,
  selectSingleAction,
  toggleActionSelection,
  type ReviewProblem,
  type ViewerCoreState
} from "@jittle-lamp/viewer-core";
import {
  ViewerModal,
  buildCurl,
  buildViewerStepChips,
  getResponseBodyString,
  seekVideo,
  type LoadVoice,
  type RowClickModifiers,
  type ViewerContextMenuState,
  type ViewerModalProps,
  type ViewerModalRow,
  type ViewerRecordingFact,
  type ViewerTab
} from "@jittle-lamp/viewer-react";

import { buildReviewedZipBlob } from "./adapters";
import { buildReviewedArchive } from "./archive-export";
import { Button } from "./components/ui/button";
import { Hint } from "./components/ui/tooltip";
import { buildViewerRows, findPrimaryHost, linkAtTime } from "./evidence-rows";
import { copyToClipboard } from "./utils";
import { TranscriptEnhancementBar, type CloudVoiceContext } from "./voice/transcript-enhancement-bar";

/** Comments and tags. Left out for watch-only viewers. */
export type EvidenceDiscussion = Partial<
  Pick<
    ViewerModalProps,
    | "comments"
    | "commentsLoading"
    | "commentDraft"
    | "commentSaving"
    | "commentNotice"
    | "onCommentDraftChange"
    | "onSubmitComment"
    | "evidenceTags"
    | "availableEvidenceTags"
    | "canUpdateEvidenceTags"
    | "evidenceTagsSaving"
    | "onEvidenceTagsChange"
  >
>;

/** What this person may do with the recording; an action left out is not offered. */
export type EvidenceActions = Partial<
  Pick<ViewerModalProps, "onShare" | "onRename" | "renaming" | "onCopyEvidence" | "onCopyLlmPrompt" | "copyingLlmPrompt" | "onTransferEvidence" | "neighbours">
>;

export type EvidenceViewerContentProps = {
  loadedArchive: SessionArchive;
  loadedTimeline: TimelineItem[];
  loadedMergeGroups: ActionMergeGroup[];
  videoSrc: string | null;
  recordingBytesInitial: Uint8Array | null;
  fetchVideoBytes: () => Promise<Uint8Array | null>;
  loadVoice: LoadVoice | null;
  cloudVoice?: CloudVoiceContext | null;
  onVideoError: (videoEl: HTMLVideoElement) => void;
  onClose: () => void;
  viewerMode?: "modal" | "page";
  closeLabel?: string;
  headerLeading?: React.ReactNode;
  // An address this recording can be opened at; without one there is no link to copy.
  linkUrl?: string | null;
  startAtSeconds?: number | null;
  onVideoReady?: () => void;
  onTabOpen?: (tab: ViewerTab) => void;
  discussion?: EvidenceDiscussion;
  actions?: EvidenceActions;
  // Public share-link viewers only watch: no ZIP download.
  canDownloadZip?: boolean;
  recordedBy?: { displayName: string; email: string | null } | null;
  // Controlled step filter (run detail page): the host owns the selected step, the viewer filters
  // the timeline by `step:<id>` and seeks the video to the step's offset whenever it changes.
  activeStepId?: string | null;
  onActiveStepIdChange?: (stepId: string | null) => void;
  // Video offsets from the run's steps; used before the archive's step annotations.
  stepOffsetsMs?: Readonly<Record<string, number>>;
  // Run detail page: the viewer sits beside the run's step list (see ViewerModalProps.embedded).
  embedded?: boolean;
  // The top-level step under the playhead, so the run's step list can mark it while playing.
  onPlayingStepIdChange?: (stepId: string | null) => void;
  // Embedded: where the page header wants the viewer's actions (Download ZIP).
  actionsContainer?: HTMLElement | null;
  // Run view: the panel renders into this drawer element instead of beside the video; `infoPanel`
  // is the host's content for its Info tab.
  paneContainer?: HTMLElement | null;
  infoPanel?: React.ReactNode;
};

type Feedback = { tone: "neutral" | "success" | "error"; text: string } | null;
type MergeDialogState = Pick<ViewerCoreState, "mergeDialogOpen" | "mergeDialogValue" | "mergeDialogError" | "pendingMergeActionIds">;

const FEEDBACK_MS = 2600;
const EMPTY_IDS: ReadonlySet<string> = new Set();
const initialContextMenu: ViewerContextMenuState = { open: false, x: 0, y: 0, rowId: null, kind: "actions", canMerge: false, canUnmerge: false };
const initialMergeDialog: MergeDialogState = { mergeDialogOpen: false, mergeDialogValue: "", mergeDialogError: null, pendingMergeActionIds: [] };

/** Tracks the active app theme by observing the `dark` class on <html>. */
function useAppTheme(): "light" | "dark" {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light"
  );
  useEffect(() => {
    const root = document.documentElement;
    const update = (): void => setTheme(root.classList.contains("dark") ? "dark" : "light");
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class", "data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/** A short message that leaves by itself; errors stay until dismissed. */
function useFeedback(): { feedback: Feedback; show: (text: string, tone: "success" | "error") => void; dismiss: () => void } {
  const [feedback, setFeedback] = useState<Feedback>(null);
  useEffect(() => {
    if (feedback?.tone !== "success") return;
    const timer = window.setTimeout(() => setFeedback(null), FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return { feedback, show: (text, tone) => setFeedback({ text, tone }), dismiss: () => setFeedback(null) };
}

function saveBlob(blob: Blob, name: string): void {
  const downloadUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = downloadUrl;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(downloadUrl);
}

/** A recording's name without the characters file systems refuse. */
export function fileNameFrom(title: string): string {
  return title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

async function readVoiceForZip(loadVoice: LoadVoice | null): Promise<Uint8Array | null> {
  if (!loadVoice) return null;
  return loadVoice().catch(() => null);
}

export function EvidenceViewerContent(props: EvidenceViewerContentProps): React.JSX.Element {
  const { loadedArchive: initialArchive, loadedTimeline: initialTimeline, onVideoError, stepOffsetsMs, embedded = false, onPlayingStepIdChange, actionsContainer = null, recordedBy = null, linkUrl = null } = props;
  const appTheme = useAppTheme();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);

  const [voiceOverride, setVoiceOverride] = useState<ArchiveVoice | null>(null);
  useEffect(() => {
    setVoiceOverride(null);
  }, [initialArchive.sessionId]);
  const loadedArchive = useMemo(
    () => (voiceOverride ? { ...initialArchive, voice: voiceOverride } : initialArchive),
    [initialArchive, voiceOverride]
  );
  const loadedTimeline = useMemo(
    () => (voiceOverride ? deriveTimeline(loadedArchive) : initialTimeline),
    [loadedArchive, initialTimeline, voiceOverride]
  );

  const [mergeGroups, setMergeGroups] = useState<ActionMergeGroup[]>(props.loadedMergeGroups);
  const [activeTab, setActiveTab] = useState<ViewerTab>("activity");
  const [query, setQuery] = useState("");
  const [subtypeFilter, setSubtypeFilter] = useState<NetworkSubtype | "all">("all");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [autoFollow, setAutoFollow] = useState(true);
  const [selectedActionIds, setSelectedActionIds] = useState<ReadonlySet<string>>(EMPTY_IDS);
  const [anchorActionId, setAnchorActionId] = useState<string | null>(null);
  const [mergeDialog, setMergeDialog] = useState<MergeDialogState>(initialMergeDialog);
  const [contextMenu, setContextMenu] = useState<ViewerContextMenuState>(initialContextMenu);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const recordingBytesRef = useRef(props.recordingBytesInitial);
  const { feedback, show: showFeedback, dismiss: dismissFeedback } = useFeedback();

  const [localStepId, setLocalStepId] = useState<string | null>(null);
  const isStepControlled = props.activeStepId !== undefined;
  const activeStepId = isStepControlled ? (props.activeStepId ?? null) : localStepId;
  const onActiveStepIdChange = props.onActiveStepIdChange;
  const seekedStepIdRef = useRef<string | null>(null);
  const playingStepIdRef = useRef<string | null>(null);
  // The row someone chose stays the current one while the video is at its moment, even when other
  // events share that moment.
  const chosenRef = useRef<{ id: string; ms: number } | null>(null);

  const archive = useMemo(() => buildReviewedArchive({ archive: loadedArchive, mergeGroups }), [loadedArchive, mergeGroups]);
  const gapMarkersMs = useMemo(() => deriveGapMarkers(loadedArchive, stepOffsetsMs ?? null), [loadedArchive, stepOffsetsMs]);
  const videoDurationHintMs = useMemo(() => getVideoDurationHintMs(loadedArchive, loadedTimeline), [loadedArchive, loadedTimeline]);
  const stepAnnotations = useMemo(() => getStepAnnotations(archive), [archive]);
  const stepChips = useMemo(() => buildViewerStepChips(archive, stepOffsetsMs ?? null), [archive, stepOffsetsMs]);
  const laneMarks = useMemo(() => deriveTimelineLaneMarks(loadedTimeline), [loadedTimeline]);
  const problems = useMemo(() => problemsToVisit(deriveProblems(loadedTimeline)), [loadedTimeline]);
  const primaryHost = useMemo(() => findPrimaryHost(loadedTimeline), [loadedTimeline]);
  const recordingFacts = useMemo(() => describeRecording(loadedArchive, loadedTimeline), [loadedArchive, loadedTimeline]);
  const tabCounts = useMemo(
    () => ({
      network: loadedTimeline.filter((item) => item.section === "network").length,
      console: loadedTimeline.filter((item) => item.section === "console").length
    }),
    [loadedTimeline]
  );
  const openItem = useMemo(() => loadedTimeline.find((item) => item.id === openItemId) ?? null, [loadedTimeline, openItemId]);

  const rows = useMemo(
    () =>
      buildViewerRows({
        timeline: loadedTimeline,
        filter: { tab: activeTab, query, subtype: subtypeFilter, problemsOnly, stepId: activeStepId },
        mergeGroups,
        steps: stepAnnotations,
        selectedIds: selectedActionIds
      }),
    [loadedTimeline, activeTab, query, subtypeFilter, problemsOnly, activeStepId, mergeGroups, stepAnnotations, selectedActionIds]
  );

  const seekTo = useCallback(
    (seconds: number): void => {
      const video = videoRef.current;
      if (video) void seekVideo(video, seconds).catch(() => onVideoError(video));
    },
    [onVideoError]
  );

  const goToItem = (id: string, offsetMs: number): void => {
    seekTo(offsetMs / 1000);
    // Read back: the video stops at its own first and last frame.
    chosenRef.current = { id, ms: (videoRef.current?.currentTime ?? 0) * 1000 };
    setActiveItemId(id);
    setAutoFollow(true);
  };

  const clearSelection = useCallback((): void => {
    setSelectedActionIds(EMPTY_IDS);
    setAnchorActionId(null);
  }, []);

  const seekToStep = useCallback(
    (stepId: string | null): void => {
      seekedStepIdRef.current = stepId;
      if (stepId === null) return;
      const offsetMs = stepOffsetsMs?.[stepId] ?? stepAnnotations.find((candidate) => candidate.stepId === stepId)?.videoOffsetMs;
      if (offsetMs !== undefined) seekTo(offsetMs / 1000);
    },
    [stepOffsetsMs, stepAnnotations, seekTo]
  );

  const selectStep = (stepId: string | null): void => {
    if (!isStepControlled) setLocalStepId(stepId);
    onActiveStepIdChange?.(stepId);
    setOpenItemId(null);
    clearSelection();
    seekToStep(stepId);
  };

  // A step chosen outside the viewer (the run step list) seeks like one chosen inside it.
  useEffect(() => {
    if (!isStepControlled || activeStepId === seekedStepIdRef.current) return;
    setOpenItemId(null);
    clearSelection();
    seekToStep(activeStepId);
  }, [isStepControlled, activeStepId, seekToStep, clearSelection]);

  const markPlayingStep = (currentMs: number): void => {
    if (!onPlayingStepIdChange) return;
    const playing = stepChips.findLast((chip) => chip.startMs <= currentMs + 50)?.stepId ?? null;
    if (playing === playingStepIdRef.current) return;
    playingStepIdRef.current = playing;
    onPlayingStepIdChange(playing);
  };

  const updateHighlight = (): void => {
    const video = videoRef.current;
    if (!video) return;
    const currentMs = video.currentTime * 1000;
    markPlayingStep(currentMs);
    const chosen = chosenRef.current;
    if (chosen && Math.abs(currentMs - chosen.ms) < 200) return;
    chosenRef.current = null;
    setActiveItemId(rows[findActiveIndex(rows, currentMs)]?.id ?? null);
  };
  // Another tab or filter lists other rows, so the current one is looked up again.
  const updateHighlightRef = useRef(updateHighlight);
  updateHighlightRef.current = updateHighlight;
  useEffect(() => updateHighlightRef.current(), [rows]);

  const openTab = (tab: ViewerTab): void => {
    setActiveTab(tab);
    props.onTabOpen?.(tab);
  };

  const selectAction = (id: string, event: RowClickModifiers): void => {
    if (event.shiftKey && anchorActionId) {
      const range = selectRowRange(rows.filter((row) => row.section === "actions"), anchorActionId, id);
      if (range.length > 0) setSelectedActionIds(new Set(range));
      return;
    }
    const current = { selectedActionIds: new Set(selectedActionIds), anchorActionId };
    const selection = event.metaKey || event.ctrlKey ? toggleActionSelection(current, id) : selectSingleAction(id);
    setSelectedActionIds(selection.selectedActionIds);
    setAnchorActionId(selection.anchorActionId);
  };

  const handleRowClick = (row: ViewerModalRow, event: RowClickModifiers): void => {
    const isUserAction = row.section === "actions" && row.kind !== "error";
    if (isUserAction) selectAction(row.id, event);
    else clearSelection();
    goToItem(row.id, row.offsetMs);
    // Words have no details; whatever is open stays open beside them.
    if (row.section === "voice") return;
    // Requests, logs and errors open; an action opens only where details are already showing.
    if (row.id === openItemId) setOpenItemId(null);
    else if (!isUserAction || openItemId !== null) setOpenItemId(row.id);
  };

  const handleRowMove = (row: ViewerModalRow): void => {
    clearSelection();
    goToItem(row.id, row.offsetMs);
    if (openItemId !== null && row.section !== "voice") setOpenItemId(row.id);
  };

  const openProblem = (problem: ReviewProblem): void => {
    // Leave whatever would hide the problem's row.
    if (activeTab === "comments" || activeTab === "info" || !rows.some((row) => row.id === problem.id)) {
      setActiveTab("activity");
      setQuery("");
      setSubtypeFilter("all");
      if (!isStepControlled) setLocalStepId(null);
    }
    clearSelection();
    goToItem(problem.id, problem.offsetMs);
    setOpenItemId(problem.id);
  };

  const closeContextMenu = useCallback((): void => setContextMenu((current) => (current.open ? { ...current, open: false } : current)), []);

  const mergeableFrom = (rowId: string): string[] => {
    const selectedIds = selectedActionIds.has(rowId) ? new Set(selectedActionIds) : new Set([rowId]);
    return getContiguousMergeableSelection(archive, mergeGroups, selectedIds);
  };

  const handleRowContextMenu = (row: ViewerModalRow, event: React.MouseEvent<HTMLButtonElement>): void => {
    const isUserAction = row.section === "actions" && row.kind !== "error";
    setContextMenu({
      open: true,
      x: event.clientX,
      y: event.clientY,
      rowId: row.id,
      kind: row.section === "network" ? "network" : "actions",
      canMerge: isUserAction && mergeableFrom(row.id).length >= 2,
      canUnmerge: isUserAction && mergeGroups.some((group) => group.id === row.id)
    });
  };

  const startMerge = (): void => {
    if (!contextMenu.rowId) return;
    const mergeable = mergeableFrom(contextMenu.rowId);
    if (mergeable.length < 2) return;
    setMergeDialog({ ...initialMergeDialog, mergeDialogOpen: true, pendingMergeActionIds: mergeable });
  };

  const unmerge = (): void => {
    setMergeGroups((current) => current.filter((group) => group.id !== contextMenu.rowId));
    clearSelection();
  };

  const submitMerge = (): void => {
    const label = mergeDialog.mergeDialogValue.trim();
    if (!label) {
      setMergeDialog((current) => ({ ...current, mergeDialogError: "Enter a name for the merged action." }));
      return;
    }
    const group = createMergeGroup({ id: `merge-${Date.now()}`, createdAt: new Date().toISOString(), label, selectedActionIds: mergeDialog.pendingMergeActionIds });
    setMergeGroups((current) => [...current, group]);
    clearSelection();
    setMergeDialog(initialMergeDialog);
  };

  const copy = (value: string, label: string): void => {
    copyToClipboard(value).then(
      () => showFeedback(`Copied ${label}`, "success"),
      () => showFeedback(`Could not copy ${label}`, "error")
    );
  };
  const copyFromRequest = (rowId: string, read: typeof buildCurl, label: string): void => {
    const payload = loadedTimeline.find((item) => item.id === rowId)?.payload;
    if (payload?.kind === "network") copy(read(payload), label);
  };
  const copyReproSteps = (): void => {
    const problem = problems.find((candidate) => candidate.id === openItemId) ?? problems[0] ?? null;
    const link = linkUrl === null ? null : linkAtTime(linkUrl, problem ? problem.offsetMs / 1000 : null);
    copy(buildReproSteps({ title: archive.name, link, timeline: loadedTimeline, problem }), "steps to reproduce");
  };

  const downloadZip = async (): Promise<void> => {
    setDownloadingZip(true);
    try {
      recordingBytesRef.current ??= await props.fetchVideoBytes();
      const bytes = recordingBytesRef.current;
      if (!bytes) {
        showFeedback("The recording could not be downloaded", "error");
        return;
      }
      const voiceBytes = await readVoiceForZip(props.loadVoice);
      saveBlob(buildReviewedZipBlob({ archive, mergeGroups, recordingBytes: bytes, voiceBytes }), `${archive.sessionId}-reviewed.zip`);
      if (props.loadVoice && !voiceBytes) {
        showFeedback("ZIP downloaded without the voice, which could not be loaded", "error");
        return;
      }
      showFeedback("ZIP downloaded", "success");
    } finally {
      setDownloadingZip(false);
    }
  };

  const downloadSubtitles = (): void => {
    const lines = loadedArchive.voice?.lines ?? [];
    saveBlob(new Blob([toWebVtt(lines)], { type: "text/vtt" }), `${fileNameFrom(archive.name) || archive.sessionId}.vtt`);
  };

  // Embedded in the run page the viewer has no header; its one action joins the page header.
  const embeddedActions =
    embedded && actionsContainer
      ? createPortal(
          <Hint label={downloadingZip ? "Preparing ZIP…" : "Download ZIP"}>
            <Button size="icon-sm" variant="ghost" aria-label="Download ZIP" disabled={downloadingZip} onClick={() => void downloadZip()}>
              <Download aria-hidden />
            </Button>
          </Hint>,
          actionsContainer
        )
      : null;

  const contextBias = useMemo(() => buildTinyAsrContextBias(loadedArchive), [loadedArchive]);

  const transcriptBanner =
    !embedded && loadedArchive.voice ? (
      <TranscriptEnhancementBar
        sessionId={loadedArchive.sessionId}
        voice={loadedArchive.voice}
        videoDurationMs={videoDurationHintMs}
        loadVoice={props.loadVoice}
        contextBias={contextBias}
        cloud={props.cloudVoice ?? null}
        onVoiceUpdated={setVoiceOverride}
        onNotify={showFeedback}
      />
    ) : null;

  return (
    <>
      <ViewerModal
        open
        embedded={embedded}
        {...(props.paneContainer !== undefined ? { paneContainer: props.paneContainer } : {})}
        {...(props.infoPanel !== undefined ? { infoPanel: props.infoPanel } : {})}
        {...(props.headerLeading !== undefined ? { headerLeading: props.headerLeading } : {})}
        {...(props.closeLabel !== undefined ? { closeLabel: props.closeLabel } : {})}
        onClose={props.onClose}
        mode={props.viewerMode ?? "modal"}
        theme={appTheme}
        title={archive.name}
        titleMeta={formatTitleMeta(loadedArchive, recordedBy?.displayName ?? null)}
        aboutEvidence={archive.recorder}
        recordingFacts={recordingFacts}
        recordedBy={recordedBy}
        {...props.actions}
        {...props.discussion}
        {...(linkUrl === null ? {} : { onCopyLink: (seconds) => copy(linkAtTime(linkUrl, seconds), seconds === null ? "link" : "link to this moment") })}
        onCopyReproSteps={copyReproSteps}
        {...(props.canDownloadZip === false ? {} : { onDownloadZip: () => void downloadZip() })}
        downloadingZip={downloadingZip}
        videoRef={videoRef}
        videoSrc={props.videoSrc}
        videoDurationHintMs={videoDurationHintMs}
        startAtSeconds={props.startAtSeconds ?? null}
        gapMarkersMs={gapMarkersMs}
        voice={loadedArchive.voice ?? null}
        loadVoice={props.loadVoice}
        onDownloadSubtitles={downloadSubtitles}
        {...(transcriptBanner ? { transcriptBanner } : {})}
        onVideoTimeUpdate={updateHighlight}
        {...(props.onVideoReady ? { onVideoReady: props.onVideoReady } : {})}
        onVideoError={() => {
          if (videoRef.current) onVideoError(videoRef.current);
        }}
        activeTab={activeTab}
        onTabChange={openTab}
        tabCounts={tabCounts}
        searchQuery={query}
        onSearchChange={setQuery}
        subtypeFilter={subtypeFilter}
        onSubtypeFilterChange={setSubtypeFilter}
        problemsOnly={problemsOnly}
        onProblemsOnlyChange={setProblemsOnly}
        rows={rows}
        primaryHost={primaryHost}
        problems={problems}
        onProblemOpen={openProblem}
        laneMarks={laneMarks}
        steps={stepChips}
        activeStepId={activeStepId}
        onStepSelect={selectStep}
        activeItemId={activeItemId}
        autoFollow={autoFollow}
        onItemClick={handleRowClick}
        onItemMove={handleRowMove}
        onItemContextMenu={handleRowContextMenu}
        onAutoFollowToggle={() => setAutoFollow(true)}
        onUserScroll={() => setAutoFollow(false)}
        timelineRef={timelineRef}
        openItem={openItem}
        onOpenItemClose={() => setOpenItemId(null)}
        onCopy={copy}
        contextMenu={contextMenu}
        onContextMenuClose={closeContextMenu}
        onContextMenuDetails={() => setOpenItemId(contextMenu.rowId)}
        onContextMenuMerge={startMerge}
        onContextMenuUnmerge={unmerge}
        onCopyCurl={(rowId) => copyFromRequest(rowId, buildCurl, "cURL command")}
        onCopyResponse={(rowId) => copyFromRequest(rowId, getResponseBodyString, "response body")}
        mergeDialog={{
          open: mergeDialog.mergeDialogOpen,
          value: mergeDialog.mergeDialogValue,
          error: mergeDialog.mergeDialogError,
          selectedCount: mergeDialog.pendingMergeActionIds.length
        }}
        onMergeValueChange={(value) => setMergeDialog((current) => ({ ...current, mergeDialogValue: value, mergeDialogError: null }))}
        onMergeConfirm={submitMerge}
        onMergeCancel={() => setMergeDialog(initialMergeDialog)}
        feedback={feedback}
        onFeedbackDismiss={dismissFeedback}
      />
      {embeddedActions}
    </>
  );
}

function formatDateTime(value: Date): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(value);
}

function formatTitleMeta(archive: SessionArchive, recordedByName: string | null): string {
  const started = new Date(archive.createdAt);
  const when = Number.isFinite(started.getTime()) ? formatDateTime(started) : null;
  return [recordedByName, when].filter(Boolean).join(", ");
}

/** When and where, for the Info tab. The player shows how long. */
function describeRecording(archive: SessionArchive, timeline: readonly TimelineItem[]): ViewerRecordingFact[] {
  const facts: ViewerRecordingFact[] = [];
  const started = new Date(archive.createdAt);
  if (Number.isFinite(started.getTime())) facts.push({ label: "Recorded", value: formatDateTime(started) });
  const page = timeline.find((item) => item.tab?.url)?.tab?.url;
  if (page) facts.push({ label: "Page", value: page, href: page });
  const interaction = timeline.find((item) => item.payload.kind === "interaction" && item.payload.page)?.payload;
  if (interaction?.kind === "interaction" && interaction.page) {
    facts.push({ label: "Window", value: `${interaction.page.viewport.width} × ${interaction.page.viewport.height}` });
  }
  if (archive.voice) facts.push({ label: "Voice", value: describeVoice(archive.voice) });
  return facts;
}

/** The language in words and how long: "American English, 0:42". */
export function describeVoice(voice: Pick<ArchiveVoice, "language" | "durationMs">): string {
  const length = formatClock(voice.durationMs / 1000);
  if (voice.language === null) return length;
  return `${nameLanguage(voice.language)}, ${length}`;
}

function nameLanguage(tag: string): string {
  const normalized = tag.trim().toLowerCase();
  if (normalized === "mul") return "Multiple languages";
  if (normalized === "en-vi") return "English + Vietnamese";
  if (normalized === "auto") return "Auto-detected";
  try {
    return new Intl.DisplayNames("en", { type: "language" }).of(tag) ?? tag;
  } catch {
    // Not a language tag this browser can read.
    return tag;
  }
}

function getVideoDurationHintMs(archive: SessionArchive, timeline: readonly TimelineItem[]): number {
  const start = Date.parse(archive.createdAt);
  const end = Date.parse(archive.updatedAt);
  const archiveDuration = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0;
  return timeline.reduce((longest, item) => Math.max(longest, item.offsetMs), archiveDuration);
}
