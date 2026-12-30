import { useMemo, useRef, useState } from "react";
import type * as React from "react";
import { flushSync } from "react-dom";
import { ChevronDown, ListFilter, Search, X } from "lucide-react";
import type { NetworkSubtype } from "@jittle-lamp/shared";

import { CommentsTab } from "./comments-tab";
import { InfoTab } from "./info-tab";
import { Inspector } from "./inspector";
import { ProblemBar, navigateProblems } from "./problem-bar";
import { useShortcuts } from "./shortcuts";
import { Stream } from "./stream";
import { TabList, type TabItem } from "./tab-list";
import { Transcript, TranscriptActions } from "./transcript";
import type { ViewerModalProps, ViewerStepChip, ViewerTab } from "./types";

import { seekVideo } from "../seek-video";

const SUBTYPES: ReadonlyArray<{ value: NetworkSubtype | "all"; label: string }> = [
  { value: "all", label: "All types" },
  { value: "fetch", label: "Fetch" },
  { value: "xhr", label: "XHR" },
  { value: "document", label: "Document" },
  { value: "script", label: "Script" },
  { value: "stylesheet", label: "Stylesheet" },
  { value: "image", label: "Image" },
  { value: "font", label: "Font" },
  { value: "media", label: "Media" },
  { value: "websocket", label: "WebSocket" },
  { value: "other", label: "Other" }
];

const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 340;
const MAX_WIDTH = 860;
const PANEL_ID = "jl-vm-panel-content";

function clampWidth(width: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));
}

export function panelTabs(props: ViewerModalProps): Array<TabItem<ViewerTab>> {
  const tabs: Array<TabItem<ViewerTab>> = [
    { id: "activity", label: "Activity", hint: "What happened, in order" },
    ...(props.voice && (props.voice.lines.length > 0 || Boolean(props.transcriptBanner)) ? [{ id: "transcript" as const, label: "Transcript" }] : []),
    { id: "network", label: "Requests", count: props.tabCounts.network },
    { id: "console", label: "Console", count: props.tabCounts.console }
  ];
  if (props.comments !== undefined) tabs.push({ id: "comments", label: "Comments", count: props.comments.length });
  tabs.push({ id: "info", label: "Info" });
  return tabs;
}

function Select(props: { label: string; value: string; isActive: boolean; onChange: (value: string) => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="jl-vm-select">
      <select aria-label={props.label} value={props.value} data-active={props.isActive ? "true" : "false"} onChange={(event) => props.onChange(event.currentTarget.value)}>
        {props.children}
      </select>
      <ChevronDown aria-hidden size={13} />
    </span>
  );
}

function stepOption(step: ViewerStepChip): string {
  const suffix = step.status === "passed" ? "" : ` (${step.status})`;
  return `${step.ordinal}. ${step.label}${suffix}`;
}

function StepSelect(props: ViewerModalProps): React.JSX.Element | null {
  const steps = props.steps ?? [];
  // The run view's own step list does the choosing there.
  if (props.embedded || steps.length === 0) return null;
  return (
    <Select label="Show one test step" value={props.activeStepId ?? ""} isActive={Boolean(props.activeStepId)} onChange={(value) => props.onStepSelect?.(value || null)}>
      <option value="">All steps</option>
      {steps.map((step) => <option key={step.stepId} value={step.stepId}>{stepOption(step)}</option>)}
    </Select>
  );
}

function TypeSelect(props: ViewerModalProps): React.JSX.Element | null {
  if (props.activeTab !== "network") return null;
  return (
    <Select
      label="Request type"
      value={props.subtypeFilter}
      isActive={props.subtypeFilter !== "all"}
      onChange={(value) => props.onSubtypeFilterChange(value as NetworkSubtype | "all")}
    >
      {SUBTYPES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  );
}

function ProblemsToggle(props: ViewerModalProps): React.JSX.Element {
  return (
    <button
      type="button"
      className="jl-vm-toggle"
      aria-pressed={props.problemsOnly}
      data-tip={props.problemsOnly ? "Showing problems only" : "Show problems only"}
      onClick={() => props.onProblemsOnlyChange(!props.problemsOnly)}
    >
      <ListFilter aria-hidden size={14} /> Problems
    </button>
  );
}

const SEARCH_HINT = { activity: "Search everything", transcript: "Search transcript", network: "Search requests", console: "Search console" } as const;

function Toolbar(props: ViewerModalProps & { searchRef: React.RefObject<HTMLInputElement | null> }): React.JSX.Element {
  const hint = SEARCH_HINT[props.activeTab as keyof typeof SEARCH_HINT];
  return (
    <div className="jl-vm-toolbar">
      <label className="jl-vm-search">
        <Search aria-hidden size={14} />
        <input
          ref={props.searchRef}
          type="search"
          placeholder={hint}
          aria-label={hint}
          value={props.searchQuery}
          onChange={(event) => props.onSearchChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            props.onSearchChange("");
            event.currentTarget.blur();
          }}
        />
        {props.embedded || props.searchQuery ? null : <kbd aria-hidden>/</kbd>}
      </label>
      <TypeSelect {...props} />
      <StepSelect {...props} />
      {props.activeTab === "transcript" ? <TranscriptActions {...props} /> : <ProblemsToggle {...props} />}
    </div>
  );
}

// Beside the run's step list: the list picks the step, the stream only says which one it is
// filtered to and lets the reviewer clear it.
function ActiveStep(props: ViewerModalProps): React.JSX.Element | null {
  const step = props.steps?.find((candidate) => candidate.stepId === props.activeStepId);
  if (!props.embedded || !step) return null;
  return (
    <div className="jl-vm-step-filter" role="status">
      <span className="jl-vm-step-caption" data-status={step.status}>
        <span className="jl-vm-step-caption-index">Step {step.ordinal}</span>
        <span className="jl-vm-step-caption-label">{step.label}</span>
      </span>
      <button type="button" className="jl-vm-text-btn" onClick={() => props.onStepSelect?.(null)}>
        <X aria-hidden size={13} /> Show all
      </button>
    </div>
  );
}

function PanelResizer(props: { width: number | null; onChange: (width: number) => void }): React.JSX.Element {
  // Until someone resizes it, the panel's width follows the window (styles/panel.ts).
  const widthOf = (divider: HTMLElement): number => props.width ?? divider.parentElement?.offsetWidth ?? DEFAULT_WIDTH;
  return (
    <div
      className="jl-vm-resizer"
      role="separator"
      aria-label="Resize panel"
      aria-orientation="vertical"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={props.width ?? DEFAULT_WIDTH}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const panel = event.currentTarget.closest(".jl-vm-panel")?.getBoundingClientRect();
        if (!panel || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        props.onChange(clampWidth(panel.right - event.clientX));
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        props.onChange(clampWidth(widthOf(event.currentTarget) + (event.key === "ArrowLeft" ? 24 : -24)));
      }}
    />
  );
}

export function ViewerPanel(props: ViewerModalProps & { shortcutsEnabled: boolean; durationSeconds: number }): React.JSX.Element {
  const { activeTab, onTabChange, problems, rows, videoRef } = props;
  // In the host's drawer the panel fills it: nothing to resize.
  const inDrawer = Boolean(props.paneContainer);
  const [width, setWidth] = useState<number | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const tabs = panelTabs(props);
  const hasSearch = activeTab !== "comments" && activeTab !== "info";

  const activeOffset = useMemo(() => rows.find((row) => row.id === props.activeItemId)?.offsetMs ?? -1, [rows, props.activeItemId]);
  const nav = navigateProblems(problems, props.openItem?.id ?? null, activeOffset);

  const seekTo = (seconds: number): void => {
    const video = videoRef.current;
    if (video) void seekVideo(video, seconds).catch(() => props.onVideoError?.());
  };
  const openComments = (): void => {
    onTabChange("comments");
    setFocusRequest((count) => count + 1);
  };
  const focusSearch = (): void => {
    // The field only exists on the event tabs, and it needs the focus before the next key arrives:
    // letters typed right after "/" would run shortcuts instead.
    if (!hasSearch) flushSync(() => onTabChange("activity"));
    searchRef.current?.focus();
    searchRef.current?.select();
  };
  const digits = Object.fromEntries(tabs.map((tab, index) => [String(index + 1), () => onTabChange(tab.id)]));
  useShortcuts(
    {
      e: () => nav.next && props.onProblemOpen(nav.next),
      E: () => nav.previous && props.onProblemOpen(nav.previous),
      "/": focusSearch,
      ...(props.comments === undefined ? {} : { c: openComments }),
      ...digits
    },
    props.shortcutsEnabled
  );

  return (
    <aside className="jl-vm-panel" aria-label="Recording details" style={width === null ? undefined : ({ "--jl-vm-panel-width": `${width}px` } as React.CSSProperties)}>
      {inDrawer ? null : <PanelResizer width={width} onChange={setWidth} />}
      <ProblemBar problems={problems} nav={nav} onOpen={props.onProblemOpen} />
      <TabList label="Recording" tabs={tabs} active={activeTab} onSelect={onTabChange} panelId={PANEL_ID} />
      <div className="jl-vm-panel-content" role="tabpanel" id={PANEL_ID} aria-label={tabs.find((tab) => tab.id === activeTab)?.label}>
        {hasSearch ? <Toolbar {...props} searchRef={searchRef} /> : null}
        {hasSearch ? <ActiveStep {...props} /> : null}
        {activeTab === "comments" ? <CommentsTab {...props} focusRequest={focusRequest} onSeekTo={seekTo} /> : null}
        {activeTab === "info" ? <InfoTab {...props} /> : null}
        {activeTab === "transcript" ? <Transcript {...props} /> : null}
        {hasSearch && activeTab !== "transcript" ? (
          <div className="jl-vm-panel-body">
            <Stream {...props} />
            {props.openItem ? <Inspector item={props.openItem} onClose={props.onOpenItemClose} onCopy={props.onCopy} /> : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
