import type * as React from "react";

import type { ReviewProblem, TimelineLaneMark, TimelineLaneSeverity } from "@jittle-lamp/viewer-core";
import type { ArchiveRecorder, ArchiveStepMode, ArchiveVoice, NetworkSubtype, TimelineItem, TimelineSection } from "@jittle-lamp/shared";

import type { LoadVoice } from "./voice-track";

/** The panel beside the video. Activity is the whole story; the others are one part of it each. */
export type ViewerTab = "activity" | "transcript" | "network" | "console" | "comments" | "info";

export type ViewerModalRow = {
  id: string;
  offsetMs: number;
  section: TimelineSection;
  label: string;
  kind: string;
  severity: TimelineLaneSeverity;
  // "click", "input", "navigation"... for user actions; picks the row's icon.
  actionType?: string;
  selected: boolean;
  merged: boolean;
  mergedRange?: string;
  tags: string[];
  statusCode?: number | null;
  subtype?: NetworkSubtype | null;
  method?: string | null;
  url?: string | null;
  durationMs?: number | null;
};

export type ViewerStepChip = {
  stepId: string;
  ordinal: number;
  label: string;
  type: string;
  status: "running" | "passed" | "failed" | "blocked" | "skipped";
  mode: ArchiveStepMode | null;
  // Where the step sits in the recording; the timeline draws one segment per step.
  startMs: number;
  endMs: number | null;
};

export type ViewerModalFeedback = {
  tone: "neutral" | "success" | "error";
  text: string;
};

export type ViewerDiscussionComment = {
  id: string;
  body: string;
  authorLabel: string;
  createdAt: number;
};

export type ViewerEvidenceTag = {
  id: string;
  name: string;
  color: string;
};

export type ViewerContextMenuState = {
  open: boolean;
  x: number;
  y: number;
  rowId: string | null;
  kind: "actions" | "network";
  canMerge: boolean;
  canUnmerge: boolean;
};

export type ViewerRecordingFact = { label: string; value: string; href?: string };

export type ViewerModalProps = {
  open: boolean;
  onClose: () => void;
  mode?: "modal" | "page";
  /** Beside a test run's step list: that list is the step filter and the page header carries the
   * title and actions, so the viewer drops its own header, step chips and keyboard shortcuts. */
  embedded?: boolean;
  /** Run view: render the panel into this element instead of beside the video; the host keeps it
   * in a drawer. The video then takes the whole body and the panel fills its container. */
  paneContainer?: HTMLElement | null;
  /** The host's own content at the top of the Info tab (run metadata, actions). Only read when the
   * panel is in a container. */
  infoPanel?: React.ReactNode;
  theme?: "light" | "dark";
  closeLabel?: string;
  /** Shown in place of the back button, for viewers who did not come from a list. */
  headerLeading?: React.ReactNode;
  /** The recordings either side in the list this one was opened from; null at an end of the list. */
  neighbours?: { onPrevious: (() => void) | null; onNext: (() => void) | null };

  title: string;
  titleMeta?: string | null;
  aboutEvidence: ArchiveRecorder;
  /** What was recorded, for the Info tab: when, how long, which page. */
  recordingFacts?: readonly ViewerRecordingFact[];
  /** The person who recorded/uploaded this evidence, when the host app knows it. */
  recordedBy?: { displayName: string; email?: string | null } | null;

  /** Opens the host's sharing dialog. */
  onShare?: () => void;
  /** Copies a link to this recording, at a moment when one is given. */
  onCopyLink?: (atSeconds: number | null) => void;
  onCopyReproSteps?: () => void;
  onRename?: () => void;
  onCopyEvidence?: () => void;
  onCopyLlmPrompt?: () => void;
  onTransferEvidence?: () => void;
  onDownloadZip?: () => void;
  renaming?: boolean;
  copyingLlmPrompt?: boolean;
  downloadingZip?: boolean;

  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoSrc?: string | null;
  videoDurationHintMs?: number;
  /** Where the video starts, from a link to a moment. */
  startAtSeconds?: number | null;
  // Video offsets (ms) of the steps; enables Skip gaps in the player. See viewer-core deriveGapMarkers.
  gapMarkersMs?: readonly number[];
  /** What someone said while recording: its words, its loudness and where it starts. */
  voice?: ArchiveVoice | null;
  /** Reads the voice file; it is asked for once someone wants to hear it. Keep it stable. */
  loadVoice?: LoadVoice | null;
  onDownloadSubtitles?: () => void;
  /** Optional status and actions pinned above the Transcript tab (e.g. AI or Whisper Small re-transcription). */
  transcriptBanner?: React.ReactNode;
  onVideoTimeUpdate: () => void;
  onVideoReady?: () => void;
  onVideoError?: () => void;

  /** Leave undefined for watch-only viewers: the Comments tab is then not offered. */
  comments?: ViewerDiscussionComment[];
  commentsLoading?: boolean;
  commentDraft?: string;
  commentSaving?: boolean;
  commentNotice?: string | null;
  onCommentDraftChange?: (value: string) => void;
  onSubmitComment?: (body: string) => void;
  evidenceTags?: ViewerEvidenceTag[];
  availableEvidenceTags?: ViewerEvidenceTag[];
  canUpdateEvidenceTags?: boolean;
  evidenceTagsSaving?: boolean;
  onEvidenceTagsChange?: (tagIds: string[]) => void;

  activeTab: ViewerTab;
  onTabChange: (tab: ViewerTab) => void;
  /** How many entries each tab holds before searching. */
  tabCounts: { network: number; console: number };
  searchQuery: string;
  onSearchChange: (value: string) => void;
  subtypeFilter: NetworkSubtype | "all";
  onSubtypeFilterChange: (value: NetworkSubtype | "all") => void;
  problemsOnly: boolean;
  onProblemsOnlyChange: (value: boolean) => void;
  /** What the open tab lists, already searched and filtered. */
  rows: ViewerModalRow[];
  /** The host most requests go to; other hosts are named on their rows. */
  primaryHost: string;
  /** What went wrong, in the order the reviewer steps through it. */
  problems: readonly ReviewProblem[];
  onProblemOpen: (problem: ReviewProblem) => void;
  /** Every item on the recording's timeline as marks (viewer-core deriveTimelineLaneMarks). */
  laneMarks?: readonly TimelineLaneMark[];
  /** Test-run steps (archive v4). Selecting one filters the stream to `step:<id>` and seeks the video. */
  steps?: ViewerStepChip[];
  activeStepId?: string | null;
  onStepSelect?: (stepId: string | null) => void;
  activeItemId: string | null;
  autoFollow: boolean;
  onItemClick: (row: ViewerModalRow, event: RowClickModifiers) => void;
  /** The arrow keys reached this row: go there, and keep an open inspector on it. */
  onItemMove: (row: ViewerModalRow) => void;
  onItemContextMenu: (row: ViewerModalRow, event: React.MouseEvent<HTMLButtonElement>) => void;
  onAutoFollowToggle: () => void;
  /** Called when the user scrolls the stream themselves (wheel, touch, or scrollbar drag) so the
   * host can pause auto-follow. */
  onUserScroll?: () => void;
  timelineRef?: React.RefObject<HTMLDivElement | null>;

  /** The request, log entry or page error open in the inspector. */
  openItem: TimelineItem | null;
  onOpenItemClose: () => void;
  onCopy: (value: string, label: string) => void;

  contextMenu: ViewerContextMenuState;
  onContextMenuClose: () => void;
  onContextMenuDetails?: () => void;
  onContextMenuMerge?: () => void;
  onContextMenuUnmerge?: () => void;
  onCopyCurl?: (rowId: string) => void;
  onCopyResponse?: (rowId: string) => void;

  mergeDialog: { open: boolean; value: string; error: string | null; selectedCount: number };
  onMergeValueChange: (v: string) => void;
  onMergeConfirm: () => void;
  onMergeCancel: () => void;

  feedback?: ViewerModalFeedback | null;
  onFeedbackDismiss?: () => void;
};

/** A click, or the arrow keys standing in for one. */
export type RowClickModifiers = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean };
