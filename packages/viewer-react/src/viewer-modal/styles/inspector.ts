export const inspectorStyles = `
.jl-vm-inspector { position: relative; flex: 0 0 var(--jl-vm-inspector-share); display: flex; flex-direction: column; min-height: 0; border-top: 1px solid var(--jl-vm-border-strong); }
.jl-vm-split { position: absolute; top: -4px; right: 0; left: 0; z-index: 4; height: 8px; cursor: row-resize; touch-action: none; }
.jl-vm-split::after { inset: 3px 0; }
.jl-vm-inspector-head { flex: 0 0 auto; display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 8px 0 16px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-inspector-title { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.jl-vm-status { flex-shrink: 0; padding: 1px 7px; border-radius: 6px; background: var(--jl-vm-selected); font-weight: 600; }
.jl-vm-status[data-tone="err"] { background: color-mix(in srgb, var(--jl-vm-danger) 14%, transparent); color: var(--jl-vm-danger); }
.jl-vm-status[data-tone="warn"] { background: color-mix(in srgb, var(--jl-vm-warn) 14%, transparent); color: var(--jl-vm-warn); }
.jl-vm-inspector-time { flex-shrink: 0; color: var(--jl-vm-muted); }
.jl-vm-inspector-bar { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 8px; border-bottom: 1px solid var(--jl-vm-border); }
.jl-vm-inspector-actions { display: flex; flex-shrink: 0; }
.jl-vm-inspector-body { flex: 1 1 0; min-height: 0; padding: 14px 16px 20px; overflow: auto; overscroll-behavior: contain; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-inspector-body:focus-visible { outline-offset: -2px; }

.jl-vm-section + .jl-vm-section, .jl-vm-code + .jl-vm-section { margin-top: 20px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-section > h3 { margin-bottom: 6px; font-size: var(--jl-vm-fs); font-weight: 600; }
.jl-vm-pair { display: grid; grid-template-columns: minmax(96px, 34%) minmax(0, 1fr); gap: 12px; padding: 2px 0; }
.jl-vm-pair-name { color: var(--jl-vm-muted); overflow-wrap: anywhere; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-value { width: fit-content; max-width: 100%; border-radius: 4px; overflow-wrap: anywhere; user-select: text; }
.jl-vm-value small { display: block; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); }
.jl-vm-value small[data-severity="error"] { color: var(--jl-vm-danger); }
.jl-vm-none { color: var(--jl-vm-muted); }
.jl-vm-code { margin: 0; font-family: var(--jl-vm-mono); font-size: calc(11.5px * var(--jl-font-scale, 1)); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2; }
.jl-vm-copyable { position: relative; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-copyable > .jl-vm-icon { position: sticky; top: 0; z-index: 1; float: right; width: 28px; height: 28px; margin: -5px -6px 0 8px; background: var(--jl-vm-bg); }
.jl-vm-code [data-token="key"] { color: var(--jl-vm-muted); }
.jl-vm-code [data-token="string"] { color: var(--jl-vm-text); }
.jl-vm-code [data-token="number"], .jl-vm-code [data-token="word"] { color: var(--jl-vm-accent); }
.jl-vm-callout { padding: 8px 12px; border-radius: 8px; background: color-mix(in srgb, var(--jl-vm-danger) 9%, transparent); color: var(--jl-vm-danger); font-weight: 500; overflow-wrap: anywhere; }
.jl-vm-callout + .jl-vm-code, .jl-vm-callout + .jl-vm-none { margin-top: 12px; }
.jl-vm-raw { margin-top: 20px; color: var(--jl-vm-muted); }
.jl-vm-raw > .jl-vm-code { margin-top: 8px; }
@media (hover: hover) and (pointer: fine) {
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-value:hover { background: var(--jl-vm-selected); }
  :is(.jl-vm-modal, .jl-vm-root) button.jl-vm-inspector-title:hover { text-decoration: underline; text-underline-offset: 3px; }
}
`;
