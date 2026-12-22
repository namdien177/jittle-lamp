// Row height is evidenceRowHeight in row-window.ts.
export const streamStyles = `
.jl-vm-stream { position: relative; flex: 1 1 0; display: flex; min-height: 96px; }
.jl-vm-list { flex: 1 1 0; min-width: 0; overflow: hidden auto; overscroll-behavior: contain; overflow-anchor: none; padding: 6px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-row { position: relative; display: flex; align-items: center; gap: 8px; width: 100%; height: 36px; padding: 0 10px 0 8px; border-radius: 7px; contain: layout style; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-row:focus-visible { outline-offset: -2px; }
.jl-vm-row-time { flex: 0 0 auto; min-width: 38px; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); white-space: nowrap; }
.jl-vm-row-icon { position: relative; flex: 0 0 20px; display: grid; place-items: center; height: 100%; color: var(--jl-vm-muted); }
.jl-vm-row-text { flex: 1 1 0; display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.jl-vm-row-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jl-vm-row-verb, .jl-vm-row-method, .jl-vm-row-note { flex-shrink: 0; color: var(--jl-vm-muted); }
.jl-vm-row-method { font-size: var(--jl-vm-fs-small); font-weight: 500; }
.jl-vm-row-note { flex-shrink: 1; min-width: 40px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--jl-vm-fs-small); }
.jl-vm-row-verb + .jl-vm-row-label { font-weight: 500; }
.jl-vm-row-status { flex: 0 0 auto; min-width: 28px; text-align: right; color: var(--jl-vm-muted); }
.jl-vm-row-duration { flex: 0 0 52px; text-align: right; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); white-space: nowrap; }

/* What an action caused and went fine: a count on its row until someone opens it. */
.jl-vm-row-fold { display: flex; align-items: center; border-radius: 7px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-row-fold > .jl-vm-row { flex: 1 1 0; min-width: 0; padding-right: 4px; background: none !important; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-fold { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; height: 26px; margin-right: 4px; padding: 0 6px; border-radius: 6px; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); white-space: nowrap; }
.jl-vm-fold > svg, .jl-vm-row-quiet .jl-vm-row-icon > svg { transition: transform 140ms var(--jl-vm-ease); }
.jl-vm-fold[aria-expanded="true"] > svg, .jl-vm-row-quiet[aria-expanded="true"] .jl-vm-row-icon > svg { transform: rotate(90deg); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-row-quiet { color: var(--jl-vm-muted); }

/* A thread runs from each action through what it caused. */
.jl-vm-row[data-nested="true"] .jl-vm-row-icon::before, :is(.jl-vm-row, .jl-vm-row-fold):has(+ .jl-vm-row[data-nested="true"]) .jl-vm-row-icon::after { content: ""; position: absolute; left: 50%; width: 1px; margin-left: -0.5px; background: var(--jl-vm-border-strong); }
.jl-vm-row[data-nested="true"] .jl-vm-row-icon::before { top: 0; height: calc(50% - 10px); }
:is(.jl-vm-row, .jl-vm-row-fold):has(+ .jl-vm-row[data-nested="true"]) .jl-vm-row-icon::after { top: calc(50% + 10px); bottom: 0; }
.jl-vm-row[data-nested="true"]:not([data-severity="error"], [data-severity="warn"]) { color: var(--jl-vm-soft); }

.jl-vm-row[data-severity="error"] .jl-vm-row-icon, .jl-vm-row-status[data-tone="err"] { color: var(--jl-vm-danger); }
.jl-vm-row[data-severity="error"] .jl-vm-row-label { color: var(--jl-vm-danger); font-weight: 500; }
.jl-vm-row[data-severity="warn"] .jl-vm-row-icon, .jl-vm-row-status[data-tone="warn"] { color: var(--jl-vm-warn); }
.jl-vm-row-status:is([data-tone="err"], [data-tone="warn"]) { font-weight: 600; }

@media (hover: hover) and (pointer: fine) {
  :is(.jl-vm-row, .jl-vm-row-fold):hover { background: var(--jl-vm-hover); }
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-fold:hover { background: var(--jl-vm-selected); color: var(--jl-vm-text); }
}
:is(.jl-vm-row, .jl-vm-row-fold > .jl-vm-row):is([data-active="true"], [data-open="true"], [data-selected="true"]), .jl-vm-row-fold:has(> .jl-vm-row:is([data-active="true"], [data-open="true"], [data-selected="true"])) { background: var(--jl-vm-selected); }
/* Where the video is. */
.jl-vm-row[data-active="true"] .jl-vm-row-time { color: var(--jl-vm-accent); font-weight: 600; }
.jl-vm-row[data-active="true"]::before { content: ""; position: absolute; top: 9px; bottom: 9px; left: 0; width: 3px; border-radius: 3px; background: var(--jl-vm-accent); }

:is(.jl-vm-modal, .jl-vm-root) .jl-vm-row-integration { height: auto; align-items: flex-start; padding-block: 8px; }
.jl-vm-row-integration .jl-vm-row-icon { height: 20px; }
.jl-vm-row-stack { flex: 1 1 0; display: grid; gap: 2px; min-width: 0; }
.jl-vm-row-statement { font-family: var(--jl-vm-mono); font-size: var(--jl-vm-fs-small); color: var(--jl-vm-muted); overflow-wrap: anywhere; white-space: pre-wrap; }
.jl-vm-row-sample { padding: 0 10px 8px 82px; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); }
.jl-vm-row-sample > summary, .jl-vm-raw > summary { cursor: pointer; }
.jl-vm-pre { max-height: 280px; margin: 6px 0 0; overflow: auto; font-family: var(--jl-vm-mono); }

.jl-vm-empty { padding: 32px 16px; color: var(--jl-vm-muted); text-align: center; text-wrap: balance; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-follow { position: absolute; bottom: 12px; left: 50%; z-index: 3; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 14px 0 11px; border: 1px solid var(--jl-vm-border-strong); border-radius: 999px; background: var(--jl-vm-raised); box-shadow: var(--jl-vm-shadow); font-weight: 500; transform: translateX(-50%); }
`;
