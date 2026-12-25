import { memo } from "react";
import type * as React from "react";
import {
  ChevronRight,
  CircleX,
  CornerDownLeft,
  Database,
  Globe,
  Keyboard,
  Layers,
  Mic,
  MousePointerClick,
  ArrowLeftRight,
  SquareTerminal,
  TextCursorInput,
  TextSelect,
  TriangleAlert,
  type LucideIcon
} from "lucide-react";
import { parseIntegrationLabel } from "@jittle-lamp/shared";
import { splitRequestUrl, type QuietGroup } from "@jittle-lamp/viewer-core";

import { formatDuration, formatRowTime, statusTone } from "./format";
import { splitActionLabel } from "./row-label";
import type { ViewerModalProps, ViewerModalRow } from "./types";

const ACTION_ICONS: Record<string, LucideIcon> = {
  click: MousePointerClick,
  input: TextCursorInput,
  submit: CornerDownLeft,
  navigation: Globe,
  keyboard: Keyboard,
  selection: TextSelect
};

function rowIcon(row: ViewerModalRow): LucideIcon {
  // Trouble looks the same wherever it came from.
  if (row.severity === "error") return CircleX;
  if (row.severity === "warn") return TriangleAlert;
  if (row.merged) return Layers;
  if (row.kind === "integration") return Database;
  if (row.section === "network") return ArrowLeftRight;
  if (row.section === "console") return SquareTerminal;
  return ACTION_ICONS[row.actionType ?? ""] ?? MousePointerClick;
}

type RowHandlers = Pick<ViewerModalProps, "onItemClick" | "onItemContextMenu">;

type StreamRowProps = RowHandlers & {
  row: ViewerModalRow;
  /** Under the action that caused it. */
  nested: boolean;
  active: boolean;
  open: boolean;
  tabbable: boolean;
  primaryHost: string;
  /** What this action caused that went fine. */
  quiet: QuietGroup | null;
  onToggleQuiet: (groupId: string) => void;
};

function RequestText(props: { row: ViewerModalRow; primaryHost: string }): React.JSX.Element {
  const { host, path } = splitRequestUrl(props.row.url ?? props.row.label);
  return (
    <span className="jl-vm-row-text" title={props.row.url ?? undefined}>
      <span className="jl-vm-row-method">{props.row.method ?? "REQ"}</span>
      <span className="jl-vm-row-label">{path}</span>
      {host && host !== props.primaryHost ? <span className="jl-vm-row-note">{host}</span> : null}
    </span>
  );
}

function ActionText(props: { row: ViewerModalRow }): React.JSX.Element {
  const label = splitActionLabel(props.row.label);
  return (
    <span className="jl-vm-row-text" title={props.row.label}>
      {label.verb ? <span className="jl-vm-row-verb">{label.verb}</span> : null}
      <span className="jl-vm-row-label">{label.target}</span>
      {label.tab ? <span className="jl-vm-row-note">{label.tab}</span> : null}
    </span>
  );
}

function RowText(props: { row: ViewerModalRow; primaryHost: string }): React.JSX.Element {
  const { row } = props;
  if (row.section === "network") return <RequestText row={row} primaryHost={props.primaryHost} />;
  if (row.section === "actions" && row.kind !== "error") return <ActionText row={row} />;
  return (
    <span className="jl-vm-row-text" title={row.label}>
      <span className="jl-vm-row-label">{row.label.split("\n")[0]}</span>
    </span>
  );
}

function RowResult(props: { row: ViewerModalRow }): React.JSX.Element | null {
  const { row } = props;
  if (row.section !== "network") return null;
  // A request without a status never got an answer.
  const status = row.statusCode ?? (row.severity === "error" ? "Failed" : "");
  return (
    <>
      <span className="jl-vm-row-status jl-vm-num" data-tone={row.severity === "error" ? "err" : statusTone(row.statusCode ?? null)}>{status}</span>
      <span className="jl-vm-row-duration jl-vm-num">{formatDuration(row.durationMs)}</span>
    </>
  );
}

export const StreamRow = memo(function StreamRow(props: StreamRowProps): React.JSX.Element {
  const { row } = props;
  const Icon = rowIcon(row);
  // A [Query]/[API] call (archive v5): the profile and row count on the row, the statement under
  // it in monospace, the sample rows behind a disclosure.
  const integration = row.kind === "integration" ? parseIntegrationLabel(row.label) : null;

  const button = (
    <button
      type="button"
      className={integration ? "jl-vm-row jl-vm-row-integration" : "jl-vm-row"}
      tabIndex={props.tabbable ? 0 : -1}
      data-kind={row.section}
      data-item-id={row.id}
      data-severity={row.severity}
      data-nested={props.nested ? "true" : "false"}
      data-active={props.active ? "true" : "false"}
      data-open={props.open ? "true" : "false"}
      data-selected={row.selected ? "true" : "false"}
      aria-current={props.active ? "true" : undefined}
      onClick={(event) => props.onItemClick(row, event)}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onItemContextMenu(row, event);
      }}
    >
      <span className="jl-vm-row-time jl-vm-num">{row.mergedRange ?? formatRowTime(row.offsetMs)}</span>
      <span className="jl-vm-row-icon"><Icon aria-hidden size={15} strokeWidth={1.9} /></span>
      {integration ? (
        <span className="jl-vm-row-stack">
          <span className="jl-vm-row-label">{integration.header}</span>
          <code className="jl-vm-row-statement">{integration.statement}</code>
        </span>
      ) : (
        <RowText row={row} primaryHost={props.primaryHost} />
      )}
      <RowResult row={row} />
    </button>
  );
  const { quiet } = props;
  if (quiet) {
    return (
      <div className="jl-vm-row-fold">
        {button}
        <button type="button" className="jl-vm-fold" aria-expanded={quiet.expanded} tabIndex={props.tabbable ? 0 : -1} onClick={() => props.onToggleQuiet(quiet.id)}>
          {quietText(quiet)} <ChevronRight aria-hidden size={13} strokeWidth={2} />
        </button>
      </div>
    );
  }
  if (!integration) return button;
  return (
    <div className="jl-vm-row-group" data-group-id={row.id}>
      {button}
      {integration.sample.length > 0 ? (
        <details className="jl-vm-row-sample">
          <summary>{integration.sample.length === 1 ? "1 sample row" : `${integration.sample.length} sample rows`}</summary>
          <pre className="jl-vm-pre">{JSON.stringify(integration.sample, null, 2)}</pre>
        </details>
      ) : null}
    </div>
  );
});

/** Something said aloud: words that wrap, with no details to open and nothing to merge. */
export const SaidRow = memo(function SaidRow(props: {
  row: ViewerModalRow;
  language: string | null;
  /** Between an action and something it caused. */
  nested: boolean;
  active: boolean;
  tabbable: boolean;
  onItemClick: ViewerModalProps["onItemClick"];
}): React.JSX.Element {
  const { row } = props;
  return (
    <button
      type="button"
      className="jl-vm-row jl-vm-row-said"
      tabIndex={props.tabbable ? 0 : -1}
      data-kind={row.section}
      data-item-id={row.id}
      data-group-id={row.id}
      data-nested={props.nested ? "true" : "false"}
      data-active={props.active ? "true" : "false"}
      aria-current={props.active ? "true" : undefined}
      onClick={(event) => props.onItemClick(row, event)}
    >
      <span className="jl-vm-row-time jl-vm-num">{formatRowTime(row.offsetMs)}</span>
      <span className="jl-vm-row-icon"><Mic aria-hidden size={15} strokeWidth={1.9} /></span>
      {/* The quotation marks are the ones of the language spoken. */}
      <q className="jl-vm-row-said-text" lang={props.language ?? undefined}>{row.label}</q>
    </button>
  );
});

function countText(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

function quietText(row: QuietGroup): string {
  const requests = row.requests > 0 ? countText(row.requests, "request", "requests") : "";
  const logs = row.logs > 0 ? countText(row.logs, "log", "logs") : "";
  return [requests, logs].filter(Boolean).join(", ");
}

/** What happened before the first action. */
export const QuietRow = memo(function QuietRow(props: { quiet: QuietGroup; active: boolean; onToggle: (groupId: string) => void }): React.JSX.Element {
  const { quiet } = props;
  return (
    <button
      type="button"
      className="jl-vm-row jl-vm-row-quiet"
      data-active={props.active ? "true" : "false"}
      aria-expanded={quiet.expanded}
      onClick={() => props.onToggle(quiet.id)}
    >
      <span className="jl-vm-row-time jl-vm-num">{formatRowTime(quiet.offsetMs)}</span>
      <span className="jl-vm-row-icon"><ChevronRight aria-hidden size={14} strokeWidth={2} /></span>
      <span className="jl-vm-row-text">{quietText(quiet)}</span>
    </button>
  );
});
