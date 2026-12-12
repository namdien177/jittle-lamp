import { getRowWindow, rowOffsets } from "./row-window";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type * as React from "react";
import { ChevronsLeft, ChevronsRight, GripVertical, ListTree } from "lucide-react";

import { formatOffset, parseIntegrationLabel, type NetworkSubtype, type TimelineSection } from "@jittle-lamp/shared";

import { NetworkDrawer } from "./drawers";
import { statusTone } from "./format";
import { ViewerNotesPane } from "./notes-pane";
import type { ViewerModalProps, ViewerModalRow, ViewerStepChip } from "./types";

const NETWORK_SUBTYPE_OPTIONS: ReadonlyArray<{ value: NetworkSubtype | "all"; label: string }> = [
  { value: "all", label: "All" },
  { value: "xhr", label: "XHR" },
  { value: "fetch", label: "Fetch" },
  { value: "document", label: "HTML" },
  { value: "stylesheet", label: "CSS" },
  { value: "script", label: "JS" },
  { value: "image", label: "Img" },
  { value: "font", label: "Font" },
  { value: "media", label: "Media" },
  { value: "websocket", label: "WS" },
  { value: "other", label: "Other" }
];

type EvidenceTab = TimelineSection | "about";
const DEFAULT_STREAM_WIDTH = 560;
const EMBEDDED_STREAM_WIDTH = 400;
// Embedded beside the run's step list the actions stream mostly repeats the steps, so it starts
// folded away; whatever the reviewer chooses is remembered on this device.
const EMBEDDED_COLLAPSED_KEY = "jl-viewer-run-stream-collapsed";

function readEmbeddedCollapsed(): boolean {
  try {
    return window.localStorage.getItem(EMBEDDED_COLLAPSED_KEY) !== "false";
  } catch {
    return true;
  }
}
const MIN_STREAM_WIDTH = 320;
const MAX_STREAM_WIDTH = 760;

function clampStreamWidth(width: number): number {
  return Math.min(MAX_STREAM_WIDTH, Math.max(MIN_STREAM_WIDTH, Math.round(width)));
}

export function getVisibleRows(tab: EvidenceTab, rows: ViewerModalRow[], searchQuery: string): ViewerModalRow[] {
  if (tab === "about") return [];
  return applyClientSearch(rows, searchQuery, tab);
}

function getCountValue(tab: EvidenceTab, count: number): string {
  if (tab === "about") return "Info";
  return String(count);
}

function getCountLabel(tab: EvidenceTab, count: number): string {
  if (tab === "about") return "Recorder details";
  if (count === 1) return "1 entry";
  return `${count} entries`;
}

function getCountTitle(tab: EvidenceTab): string {
  if (tab === "actions") return "Number of actions";
  if (tab === "console") return "Number of logs";
  if (tab === "network") return "Number of network entries";
  return "Recorder details";
}

export function EvidencePane(props: ViewerModalProps): React.JSX.Element {
  const localRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = props.timelineRef ?? localRef;
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [activeTab, setActiveTab] = useState<EvidenceTab>(props.activeSection);
  // In the host's drawer the pane fills it: nothing to collapse or resize.
  const inDrawer = Boolean(props.paneContainer);
  const [collapsedState, setCollapsedState] = useState(() => (props.embedded && typeof window !== "undefined" ? readEmbeddedCollapsed() : false));
  const collapsed = inDrawer ? false : collapsedState;
  const setCollapsed = (next: boolean): void => {
    setCollapsedState(next);
    if (!props.embedded) return;
    try {
      window.localStorage.setItem(EMBEDDED_COLLAPSED_KEY, String(next));
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this view.
    }
  };
  const [streamWidth, setStreamWidth] = useState(props.embedded ? EMBEDDED_STREAM_WIDTH : DEFAULT_STREAM_WIDTH);
  useEffect(() => setActiveTab(props.activeSection), [props.activeSection]);
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent): void => {
      const resize = resizeRef.current;
      if (!resize) return;
      setStreamWidth(clampStreamWidth(resize.startWidth + resize.startX - event.clientX));
    };
    const handlePointerUp = (): void => {
      resizeRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      handlePointerUp();
    };
  }, []);

  const sectionLabels = {
    actions: "Actions",
    console: "Logs",
    network: "Requests",
    about: "Info"
  } as const;
  const filteredRows = useMemo(() => getVisibleRows(activeTab, props.rows, props.searchQuery), [activeTab, props.rows, props.searchQuery]);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const [heights, setHeights] = useState(new Map<string, number>());
  const offsets = useMemo(() => rowOffsets(filteredRows, heights), [filteredRows, heights]);
  const virtual = props.compact && filteredRows.length > 100;
  let rowWindow = { start: 0, end: filteredRows.length, before: 0, after: 0 };
  if (virtual) rowWindow = getRowWindow(offsets, viewport.top, viewport.height);
  useLayoutEffect(() => {
    const list = timelineRef.current;
    // Only integration rows can change height as samples open or statements wrap.
    if (!virtual || !list || activeTab !== "actions") return;
    const observer = new ResizeObserver(entries => {
      setHeights(previous => {
        const next = new Map(previous);
        for (const entry of entries) {
          const id = entry.target.getAttribute("data-group-id");
          if (id && entry.contentRect.height > 0) next.set(id, entry.contentRect.height);
        }
        return next;
      });
    });
    for (const group of list.querySelectorAll("[data-group-id]")) observer.observe(group);
    return () => observer.disconnect();
  }, [activeTab, collapsed, filteredRows, rowWindow.start, rowWindow.end, timelineRef, virtual]);
  useEffect(() => {
    const list = timelineRef.current;
    if (!list) return;
    const measure = (): void => setViewport({ top: list.scrollTop, height: list.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, [activeTab, collapsed, timelineRef]);
  useLayoutEffect(() => {
    const list = timelineRef.current;
    if (!list) return;
    list.scrollTop = 0;
    setViewport({ top: 0, height: list.clientHeight });
  }, [activeTab, props.searchQuery, props.subtypeFilter, timelineRef]);
  useLayoutEffect(() => {
    if (!virtual || !props.autoFollow || !props.activeItemId) return;
    const index = filteredRows.findIndex(row => row.id === props.activeItemId);
    const list = timelineRef.current;
    if (!list || index < 0) return;
    const top = offsets[index]!;
    if (top < list.scrollTop || offsets[index + 1]! > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - list.clientHeight / 2);
      setViewport({ top: list.scrollTop, height: list.clientHeight });
    }
  }, [props.activeItemId, props.autoFollow, filteredRows, offsets, virtual, timelineRef]);
  const activeCountValue = getCountValue(activeTab, filteredRows.length);
  const activeCountLabel = getCountLabel(activeTab, filteredRows.length);
  const activeCountTitle = getCountTitle(activeTab);

  return (
    <div
      className="jl-vm-right"
      data-collapsed={collapsed ? "true" : "false"}
      style={{ "--jl-vm-stream-width": `${streamWidth}px` } as React.CSSProperties}
    >
      {inDrawer ? null : collapsed ? (
        <button
          type="button"
          className="jl-vm-stream-rail"
          aria-label="Expand Evidence stream"
          data-tip={props.embedded ? "Actions, requests and logs" : "Expand"} data-tip-side="left"
          onClick={() => setCollapsed(false)}
        >
          {props.embedded ? <ListTree aria-hidden size={16} strokeWidth={2} /> : <ChevronsLeft aria-hidden size={16} strokeWidth={2} />}
          {props.embedded ? null : <span>Evidence stream</span>}
        </button>
      ) : (
        <div
          className="jl-vm-stream-resizer"
          role="separator"
          aria-label="Resize Evidence stream"
          aria-orientation="vertical"
          aria-valuemin={MIN_STREAM_WIDTH}
          aria-valuemax={MAX_STREAM_WIDTH}
          aria-valuenow={streamWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            event.preventDefault();
            resizeRef.current = { startX: event.clientX, startWidth: streamWidth };
            document.body.style.cursor = "col-resize";
            document.body.style.userSelect = "none";
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const direction = event.key === "ArrowLeft" ? 1 : -1;
            setStreamWidth((width) => clampStreamWidth(width + direction * 24));
          }}
        >
          <GripVertical aria-hidden size={14} strokeWidth={2} />
        </div>
      )}
      <div className="jl-vm-evidence">
        {!props.compact ? <div className="jl-vm-pane-heading">
          <div className="jl-vm-pane-title">
            <span className="jl-vm-eyebrow">Evidence stream</span>
            <strong>{sectionLabels[activeTab]}</strong>
          </div>
          <div className="jl-vm-pane-heading-actions">
            <span
              className="jl-vm-pane-count"
              data-count={activeCountValue}
              data-tip={activeCountTitle}
              aria-label={activeCountTitle}
            >
              {activeCountLabel}
            </span>
          </div>
        </div> : null}
        <div className="jl-vm-tabs-row">
          <div className="jl-vm-tabs">
            {inDrawer ? null : (
              <button
                type="button"
                className="jl-vm-icon-btn"
                aria-label="Collapse Evidence stream"
                data-tip="Collapse"
                onClick={() => setCollapsed(true)}
              >
                <ChevronsRight aria-hidden size={16} strokeWidth={2} />
              </button>
            )}
            {(["actions", "network", "console", "about"] as const).map((section) => (
              <button
                key={section}
                type="button"
                className="jl-vm-tab"
                aria-pressed={section === activeTab}
                data-active={section === activeTab ? "true" : "false"}
                onClick={() => {
                  setActiveTab(section);
                  if (section !== "about") props.onSectionChange(section);
                  else props.onInfoOpen?.();
                }}
              >
                {sectionLabels[section]}
              </button>
            ))}
          </div>
          {activeTab === "about" ? null : (
            <input
              className="jl-vm-search"
              type="search"
              placeholder="Search…"
              aria-label="Search evidence entries"
              value={props.searchQuery}
              onChange={(event) => props.onSearchChange(event.currentTarget.value)}
            />
          )}
        </div>
        {activeTab !== "about" && props.embedded && props.activeStepId ? (
          <ActiveStepFilter step={props.steps?.find((step) => step.stepId === props.activeStepId) ?? null} onClear={() => props.onStepSelect?.(null)} />
        ) : null}
        {activeTab !== "about" && !props.embedded && props.steps && props.steps.length > 0 ? (
          <div className="jl-vm-filters" role="group" aria-label="Filter by test step">
            <button
              type="button"
              className="jl-vm-chip"
              data-active={props.activeStepId ? "false" : "true"}
              onClick={() => props.onStepSelect?.(null)}
            >
              All steps
            </button>
            {props.steps.map((step) => (
              <button
                key={step.stepId}
                type="button"
                className="jl-vm-chip jl-vm-step-chip"
                data-status={step.status}
                data-step-id={step.stepId}
                data-active={step.stepId === props.activeStepId ? "true" : "false"}
                data-tip={`${step.label} · ${step.status}${step.mode ? ` · ${step.mode}` : ""}`}
                onClick={() => props.onStepSelect?.(step.stepId === props.activeStepId ? null : step.stepId)}
              >
                {step.ordinal}. {step.label.length > 32 ? `${step.label.slice(0, 31)}…` : step.label}
              </button>
            ))}
          </div>
        ) : null}
        {activeTab === "network" ? (
          <div className="jl-vm-filters">
            {NETWORK_SUBTYPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="jl-vm-chip"
                data-active={opt.value === props.subtypeFilter ? "true" : "false"}
                onClick={() => props.onSubtypeFilterChange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="jl-vm-list-wrap">
          {activeTab === "about" ? (
            inDrawer ? (
              <div className="jl-vm-about jl-vm-drawer-info">
                {props.infoPanel ?? <AboutEvidencePanel about={props.aboutEvidence} recordedBy={props.recordedBy ?? null} />}
                <ViewerNotesPane {...props} compact={false} />
              </div>
            ) : (
              <AboutEvidencePanel about={props.aboutEvidence} recordedBy={props.recordedBy ?? null} />
            )
          ) : (
            <div
              className="jl-vm-list"
              ref={timelineRef}
              tabIndex={0}
              aria-label={`${sectionLabels[activeTab]} entries`}
              onScroll={event => {
                if (virtual) setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });
              }}
              onKeyDown={event => {
                // Native paging scrolls the list without firing wheel or pointer events.
                if (["Home", "End", "PageUp", "PageDown"].includes(event.key)) props.onUserScroll?.();
                if (!virtual || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
                const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-item-id]");
                const current = filteredRows.findIndex(row => row.id === button?.dataset.itemId);
                const next = Math.max(0, Math.min(filteredRows.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
                const row = filteredRows[next];
                if (!row) return;
                event.preventDefault();
                props.onUserScroll?.();
                event.currentTarget.scrollTop = offsets[next]!;
                setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });
                requestAnimationFrame(() => {
                  const buttons = timelineRef.current?.querySelectorAll<HTMLButtonElement>("[data-item-id]");
                  Array.from(buttons ?? []).find(button => button.dataset.itemId === row.id)?.focus({ preventScroll: true });
                });
              }}
              onWheel={() => props.onUserScroll?.()}
              onTouchMove={() => props.onUserScroll?.()}
              onPointerDown={(event) => {
                // A pointerdown on the list itself (not on a row) is a
                // scrollbar drag or padding press — treat it as manual scroll.
                if (event.target === event.currentTarget) props.onUserScroll?.();
              }}
            >
              <div style={{ height: rowWindow.before }} aria-hidden />
              {filteredRows.length === 0 ? (
                <div className="jl-vm-empty">No entries match.</div>
              ) : (
                filteredRows.slice(rowWindow.start, rowWindow.end).map((row) => (
                  <EvidenceRow
                    key={row.id}
                    row={row}
                    active={row.id === props.activeItemId}
                    onItemClick={props.onItemClick}
                    onItemContextMenu={props.onItemContextMenu}
                  />
                ))
              )}
              <div style={{ height: rowWindow.after }} aria-hidden />
            </div>
          )}
          {activeTab !== "about" && !props.autoFollow ? (
            <button type="button" className="jl-vm-focus-btn" onClick={props.onAutoFollowToggle}>
              ↓ Focus
            </button>
          ) : null}
          {activeTab !== "about" && props.drawerItem ? (
            <NetworkDrawer item={props.drawerItem} onClose={props.onDrawerClose} onCopy={props.onCopy} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

const desktopSourceLabels = { display: "Display", window: "Window", application: "App" } as const;

export function describeRecorder(about: ViewerModalProps["aboutEvidence"]): {
  title: string;
  name: string;
  rows: Array<[string, string]>;
} {
  switch (about.kind) {
    case "e2e-runner":
      return {
        title: "Runner used",
        name: about.runner.name,
        rows: [
          ["Runner", about.runner.name],
          ["Runner version", about.runner.version],
          ["Engine", about.runner.engine ? `${about.runner.engine.name} ${about.runner.engine.version}` : "Not saved"],
          [
            "Browser",
            about.runner.browser
              ? `${about.runner.browser.name}${about.runner.browser.version ? ` ${about.runner.browser.version}` : ""}${about.runner.browser.headless ? " (headless)" : ""}`
              : "Not saved"
          ],
          ["Test case", about.testRun?.testCaseKey ?? about.testRun?.testCaseId ?? "Not saved"],
          ["Recorder type", "E2E runner"]
        ]
      };
    case "desktop-recorder": {
      const { source } = about.recorder;
      const rows: Array<[string, string]> = [[desktopSourceLabels[source.type], source.name]];
      if (source.bundleId) rows.push(["Bundle ID", source.bundleId]);
      rows.push(["App version", about.recorder.version], ["OS", about.recorder.os], ["Recorder type", "Jittle Lamp for Mac"]);
      return { title: "Recorded with", name: "Jittle Lamp for Mac", rows };
    }
    case "browser-extension":
      return {
        title: "Extension used",
        name: about.extension.name,
        rows: [
          ["Extension", about.extension.name],
          ["Extension version", about.extension.version],
          ["Extension ID", about.extension.extensionId ?? "Not saved"],
          ["Manifest [extension config]", about.extension.manifestVersion ? `MV${about.extension.manifestVersion}` : "Not saved"],
          ["Recorder type", "Chrome extension"]
        ]
      };
  }
}

function AboutEvidencePanel(props: {
  about: ViewerModalProps["aboutEvidence"];
  recordedBy: NonNullable<ViewerModalProps["recordedBy"]> | null;
}): React.JSX.Element {
  const recordedBy = props.recordedBy;
  const { title: recorderTitle, name: recorderName, rows: recorderRows } = describeRecorder(props.about);

  return (
    <div className="jl-vm-about">
      {recordedBy ? (
        <div className="jl-vm-about-card">
          <span className="jl-vm-eyebrow">Recorded by</span>
          <strong>{recordedBy.displayName}</strong>
          <dl className="jl-vm-about-list">
            <div className="jl-vm-about-row">
              <dt>Name</dt>
              <dd>{recordedBy.displayName}</dd>
            </div>
            <div className="jl-vm-about-row">
              <dt>Email</dt>
              <dd>{recordedBy.email ?? "Not available"}</dd>
            </div>
          </dl>
        </div>
      ) : null}
      <div className="jl-vm-about-card">
        <span className="jl-vm-eyebrow">{recorderTitle}</span>
        <strong>{recorderName}</strong>
        <dl className="jl-vm-about-list">
          {recorderRows.map(([label, value]) => (
            <div key={label} className="jl-vm-about-row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function EvidenceRow(props: {
  row: ViewerModalRow;
  active: boolean;
  onItemClick: ViewerModalProps["onItemClick"];
  onItemContextMenu: ViewerModalProps["onItemContextMenu"];
}): React.JSX.Element {
  const row = props.row;
  const offset = row.mergedRange ?? formatOffset(row.offsetMs);
  const duration =
    row.durationMs !== null && row.durationMs !== undefined
      ? `${Math.round(row.durationMs)}ms`
      : "";
  const url = row.url ?? row.label;
  // A [Query]/[API] call (archive v5): the profile and row count on the row, the statement under
  // it in monospace, the sample rows behind a disclosure.
  const integration = row.kind === "integration" ? parseIntegrationLabel(row.label) : null;
  if (integration) {
    return (
      <div className="jl-vm-row-group" data-group-id={row.id} data-active={String(props.active)}>
        <button
          type="button"
          className="jl-vm-row jl-vm-row-integration"
          data-kind={row.section}
          data-item-id={row.id}
          data-active={props.active ? "true" : "false"}
          data-selected={row.selected ? "true" : "false"}
          onClick={(event) => {
            event.stopPropagation();
            props.onItemClick(row, event);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onItemContextMenu(row, event);
          }}
        >
          <span className="jl-vm-row-offset">{offset}</span>
          <span className="jl-vm-row-dot" data-kind="integration" />
          <span className="jl-vm-row-main">
            <span className="jl-vm-row-label">{integration.header}</span>
            <code className="jl-vm-row-statement">{integration.statement}</code>
          </span>
        </button>
        {integration.sample.length > 0 ? (
          <details className="jl-vm-row-sample">
            <summary>{integration.sample.length === 1 ? "1 sample row" : `${integration.sample.length} sample rows`}</summary>
            <pre className="jl-vm-pre">{JSON.stringify(integration.sample, null, 2)}</pre>
          </details>
        ) : null}
      </div>
    );
  }

  return (
    <button
      type="button"
      className="jl-vm-row"
      data-kind={row.section}
      data-item-id={row.id}
      data-active={props.active ? "true" : "false"}
      data-selected={row.selected ? "true" : "false"}
      onClick={(event) => {
        event.stopPropagation();
        props.onItemClick(row, event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onItemContextMenu(row, event);
      }}
    >
      {row.section === "network" ? (
        <>
          <span className="jl-vm-row-offset">{offset}</span>
          <span className="jl-vm-row-method" data-method={row.method ?? undefined}>
            {row.method ?? "REQ"}
          </span>
          <span className="jl-vm-row-main">
            <span className="jl-vm-row-label">{url}</span>
            <span className="jl-vm-row-sub">{row.subtype ?? "other"}</span>
          </span>
          <span className="jl-vm-row-status" data-tone={statusTone(row.statusCode ?? null)}>
            {row.statusCode ?? ""}
          </span>
          <span className="jl-vm-row-duration">{duration}</span>
        </>
      ) : (
        <>
          <span className="jl-vm-row-offset">{offset}</span>
          <span className="jl-vm-row-dot" data-kind={row.kind} />
          <span className="jl-vm-row-label">{row.label}</span>
          <span className="jl-vm-row-status" data-tone={statusTone(row.statusCode ?? null)}>
            {row.statusCode ?? ""}
          </span>
        </>
      )}
    </button>
  );
}

function applyClientSearch(
  rows: ViewerModalRow[],
  query: string,
  section: TimelineSection
): ViewerModalRow[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return rows;
  if (section === "network") return rows;
  return rows.filter((row) => row.label.toLowerCase().includes(trimmed));
}

// Embedded beside the run's step list: the list picks the step, the stream only says which one
// it is filtered to and lets the reviewer clear it.
function ActiveStepFilter(props: { step: ViewerStepChip | null; onClear: () => void }): React.JSX.Element {
  return (
    <div className="jl-vm-filters jl-vm-step-filter" role="status">
      <span className="jl-vm-step-filter-label" data-status={props.step?.status ?? "passed"}>
        <span className="jl-vm-step-filter-dot" aria-hidden />
        Step {props.step?.ordinal ?? "?"}
        {props.step ? <span className="jl-vm-step-filter-text">{props.step.label}</span> : null}
      </span>
      <button type="button" className="jl-vm-chip" onClick={props.onClear}>
        Show all
      </button>
    </div>
  );
}
