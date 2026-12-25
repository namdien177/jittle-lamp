import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type * as React from "react";
import { X } from "lucide-react";

import { RowContextMenu } from "./context-menu";
import { commentMoment } from "./format";
import { injectStyles } from "./inject-styles";
import { MergeActionsDialog } from "./merge-dialog";
import { ViewerPanel, panelTabs } from "./panel";
import { ShortcutSheet } from "./shortcut-sheet";
import { useShortcuts, useShortcutsPreference } from "./shortcuts";
import type { TimelineComment } from "./timeline";
import { ViewerTooltipLayer } from "./tooltip-layer";
import { EvidenceVideoPlayer } from "./video-player";
import { ViewerHeader } from "./viewer-header";
import type { ViewerDiscussionComment, ViewerModalFeedback, ViewerModalProps } from "./types";

function commentPins(comments: readonly ViewerDiscussionComment[] | undefined, durationSeconds: number): TimelineComment[] {
  return (comments ?? []).flatMap((comment) => {
    const seconds = commentMoment(comment.body, durationSeconds);
    if (seconds === null) return [];
    return [{ id: comment.id, seconds, label: `${comment.authorLabel}: ${comment.body}` }];
  });
}

function Feedback(props: { feedback: ViewerModalFeedback; onDismiss?: (() => void) | undefined }): React.JSX.Element {
  return (
    <div className="jl-vm-feedback" data-tone={props.feedback.tone} role="status">
      <span>{props.feedback.text}</span>
      {props.onDismiss ? (
        <button type="button" className="jl-vm-icon" aria-label="Dismiss" onClick={props.onDismiss}>
          <X aria-hidden size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function ViewerModal(props: ViewerModalProps): React.JSX.Element | null {
  injectStyles();
  const mode = props.mode ?? "modal";
  const theme = props.theme ?? "dark";
  const embedded = props.embedded === true;
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [shortcutsOn, setShortcutsOn] = useShortcutsPreference();
  // The run view has its own keys for moving between steps.
  const shortcutsEnabled = props.open && shortcutsOn && !embedded && !sheetOpen;
  const durationSeconds = (props.videoDurationHintMs ?? 0) / 1000;
  const timelineComments = useMemo(() => commentPins(props.comments, durationSeconds), [props.comments, durationSeconds]);
  const { neighbours } = props;
  useShortcuts({ "?": () => setSheetOpen(true), "[": () => neighbours?.onPrevious?.(), "]": () => neighbours?.onNext?.() }, shortcutsEnabled);

  const { open, contextMenu, openItem, mergeDialog, onContextMenuClose, onOpenItemClose, onClose } = props;
  useEffect(() => {
    if (!open || sheetOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (contextMenu.open) {
        onContextMenuClose();
        return;
      }
      if (openItem) {
        onOpenItemClose();
        return;
      }
      if (!mergeDialog.open && mode === "modal") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, sheetOpen, contextMenu.open, openItem, mergeDialog.open, mode, onClose, onContextMenuClose, onOpenItemClose]);

  if (!props.open) return null;

  const panel = <ViewerPanel {...props} shortcutsEnabled={shortcutsEnabled} durationSeconds={durationSeconds} />;
  // The run view keeps the panel in its own drawer. It renders there inside a second themed root,
  // so the viewer's tokens and tooltips still apply, and the body holds only the video.
  const inDrawer = props.paneContainer !== undefined;
  const drawer = props.paneContainer
    ? createPortal(
        <div className="jl-vm-root jl-vm-drawer-pane" data-jl-theme={theme} data-embedded="true">
          {panel}
          <ViewerTooltipLayer />
        </div>,
        props.paneContainer
      )
    : null;
  const openProblem = props.onProblemOpen;

  const viewer = (
    <div
      className={mode === "page" ? "jl-vm-root" : "jl-vm-modal"}
      data-jl-theme={theme}
      data-embedded={embedded ? "true" : "false"}
      role={mode === "modal" ? "dialog" : undefined}
      aria-modal={mode === "modal" ? "true" : undefined}
      aria-label={props.title}
    >
      {embedded ? null : (
        <ViewerHeader {...props} mode={mode} panelOpen={panelOpen} onPanelToggle={() => setPanelOpen(!panelOpen)} onShowShortcuts={() => setSheetOpen(true)} />
      )}
      <div className="jl-vm-body">
        <EvidenceVideoPlayer
          {...props}
          {...(props.comments ? { timelineComments } : {})}
          shortcutsEnabled={shortcutsEnabled}
          onProblemOpen={(problem) => {
            setPanelOpen(true);
            openProblem(problem);
          }}
        />
        {inDrawer || !panelOpen ? null : panel}
      </div>
      {drawer}
      <RowContextMenu {...props} />
      <MergeActionsDialog {...props} />
      {sheetOpen ? (
        <ShortcutSheet
          enabled={shortcutsOn}
          comments={props.comments !== undefined}
          neighbours={neighbours !== undefined}
          skipGaps={(props.gapMarkersMs?.length ?? 0) > 0}
          voice={Boolean(props.loadVoice)}
          subtitles={(props.voice?.lines.length ?? 0) > 0}
          tabCount={panelTabs(props).length}
          onEnabledChange={setShortcutsOn}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
      {props.feedback ? <Feedback feedback={props.feedback} onDismiss={props.onFeedbackDismiss} /> : null}
      <ViewerTooltipLayer />
    </div>
  );

  if (mode === "page") return viewer;
  return (
    <div
      className="jl-vm-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      {viewer}
    </div>
  );
}

export { buildCurl, getResponseBodyString } from "./curl";
export { buildViewerStepChips } from "./step-chips";
export type { LoadVoice } from "./voice-track";
export type {
  RowClickModifiers,
  ViewerContextMenuState,
  ViewerDiscussionComment,
  ViewerEvidenceTag,
  ViewerModalFeedback,
  ViewerModalProps,
  ViewerModalRow,
  ViewerRecordingFact,
  ViewerStepChip,
  ViewerTab
} from "./types";
