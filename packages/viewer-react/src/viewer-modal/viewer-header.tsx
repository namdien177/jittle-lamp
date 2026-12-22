import type * as React from "react";
import {
  ArrowLeft,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyPlus,
  Download,
  Ellipsis,
  Keyboard,
  Link2,
  ListOrdered,
  PanelRight,
  Pencil,
  Share,
  Sparkles,
  TimerReset,
  X
} from "lucide-react";

import { formatClock } from "./format";
import { ViewerMenu, type ViewerMenuItem } from "./menu";
import type { ViewerModalProps } from "./types";

type HeaderProps = ViewerModalProps & {
  mode: "modal" | "page";
  panelOpen: boolean;
  onPanelToggle: () => void;
  onShowShortcuts: () => void;
};

const ICON = { "aria-hidden": true, size: 15, strokeWidth: 1.9 } as const;

function copyItems(props: HeaderProps): ViewerMenuItem[] {
  const items: ViewerMenuItem[] = [];
  const { onCopyLink, onCopyReproSteps, onCopyLlmPrompt } = props;
  if (onCopyLink) {
    const seconds = Math.floor(props.videoRef.current?.currentTime ?? 0);
    items.push({ key: "link", label: "Link", icon: <Link2 {...ICON} />, onSelect: () => onCopyLink(null) });
    if (seconds > 0) items.push({ key: "moment", label: `Link at ${formatClock(seconds)}`, icon: <TimerReset {...ICON} />, onSelect: () => onCopyLink(seconds) });
  }
  if (onCopyReproSteps) items.push({ key: "steps", label: "Steps to reproduce", icon: <ListOrdered {...ICON} />, onSelect: onCopyReproSteps });
  if (onCopyLlmPrompt) {
    items.push({ key: "prompt", label: props.copyingLlmPrompt ? "Preparing…" : "Prompt for an AI assistant", icon: <Sparkles {...ICON} />, disabled: props.copyingLlmPrompt === true, onSelect: onCopyLlmPrompt });
  }
  return items;
}

function moreItems(props: HeaderProps): ViewerMenuItem[] {
  const items: ViewerMenuItem[] = [];
  if (props.onRename) items.push({ key: "rename", label: props.renaming ? "Saving…" : "Rename", icon: <Pencil {...ICON} />, disabled: props.renaming === true, onSelect: props.onRename });
  if (props.onDownloadZip) {
    items.push({ key: "download", label: props.downloadingZip ? "Preparing…" : "Download ZIP", icon: <Download {...ICON} />, disabled: props.downloadingZip === true, onSelect: props.onDownloadZip });
  }
  if (props.onCopyEvidence) items.push({ key: "duplicate", label: "Copy to another organisation", icon: <CopyPlus {...ICON} />, separated: true, onSelect: props.onCopyEvidence });
  if (props.onTransferEvidence) items.push({ key: "transfer", label: "Move to another organisation", icon: <ArrowRightLeft {...ICON} />, onSelect: props.onTransferEvidence });
  items.push({ key: "shortcuts", label: "Keyboard shortcuts", icon: <Keyboard {...ICON} />, hint: "?", separated: true, onSelect: props.onShowShortcuts });
  return items;
}

function Leading(props: HeaderProps): React.JSX.Element | null {
  if (props.headerLeading) return <>{props.headerLeading}</>;
  if (props.mode === "modal") return null;
  const label = props.closeLabel ?? "Back";
  return (
    <button type="button" className="jl-vm-back" aria-label={label} data-tip={label} onClick={props.onClose}>
      <ArrowLeft aria-hidden size={17} />
    </button>
  );
}

function Neighbours(props: { neighbours: NonNullable<ViewerModalProps["neighbours"]> }): React.JSX.Element {
  const { onPrevious, onNext } = props.neighbours;
  return (
    <div className="jl-vm-neighbours">
      <button type="button" className="jl-vm-icon" aria-label="Previous recording" data-tip="Previous recording ([)" disabled={!onPrevious} onClick={() => onPrevious?.()}>
        <ChevronUp aria-hidden size={17} />
      </button>
      <button type="button" className="jl-vm-icon" aria-label="Next recording" data-tip="Next recording (])" disabled={!onNext} onClick={() => onNext?.()}>
        <ChevronDown aria-hidden size={17} />
      </button>
    </div>
  );
}

export function ViewerHeader(props: HeaderProps): React.JSX.Element {
  const canCopy = Boolean(props.onCopyLink ?? props.onCopyReproSteps ?? props.onCopyLlmPrompt);
  const panelLabel = props.panelOpen ? "Hide panel" : "Show panel";
  return (
    <header className="jl-vm-header">
      <Leading {...props} />
      {props.neighbours ? <Neighbours neighbours={props.neighbours} /> : null}
      <div className="jl-vm-heading">
        <h1 className="jl-vm-title" title={props.title}>{props.title}</h1>
        {props.titleMeta ? <span className="jl-vm-title-meta">{props.titleMeta}</span> : null}
      </div>
      <div className="jl-vm-actions">
        {canCopy ? (
          <ViewerMenu label="Copy" triggerClassName="jl-vm-btn" items={() => copyItems(props)} trigger={<><Copy {...ICON} /><span className="jl-vm-btn-label">Copy</span></>} tip="Copy" />
        ) : null}
        {props.onShare ? (
          <button type="button" className="jl-vm-btn" data-primary="true" onClick={props.onShare}>
            <Share {...ICON} /><span className="jl-vm-btn-label">Share</span>
          </button>
        ) : null}
        <ViewerMenu label="More options" triggerClassName="jl-vm-icon" items={() => moreItems(props)} trigger={<Ellipsis aria-hidden size={17} />} tip="More options" />
        <button type="button" className="jl-vm-icon" aria-label={panelLabel} aria-pressed={props.panelOpen} data-tip={panelLabel} onClick={props.onPanelToggle}>
          <PanelRight aria-hidden size={16} />
        </button>
        {props.mode === "modal" ? (
          <button type="button" className="jl-vm-icon" aria-label={props.closeLabel ?? "Close viewer"} data-tip="Close" onClick={props.onClose}>
            <X aria-hidden size={17} />
          </button>
        ) : null}
      </div>
    </header>
  );
}
