export const panelStyles = `
.jl-vm-panel { position: relative; flex: 0 0 auto; display: flex; flex-direction: column; width: min(var(--jl-vm-panel-width, clamp(390px, 38cqw, 480px)), 58cqw); min-width: 0; min-height: 0; border-left: 1px solid var(--jl-vm-border); background: var(--jl-vm-bg); }
.jl-vm-resizer { position: absolute; top: 0; bottom: 0; left: -4px; z-index: 6; width: 8px; cursor: col-resize; touch-action: none; }
.jl-vm-resizer::after, .jl-vm-split::after { content: ""; position: absolute; background: var(--jl-vm-accent); opacity: 0; transition: opacity 120ms ease; }
.jl-vm-resizer::after { inset: 0 3px; }
:is(.jl-vm-resizer, .jl-vm-split):is(:hover, :active, :focus-visible)::after { opacity: 1; }
:is(.jl-vm-modal, .jl-vm-root) :is(.jl-vm-resizer, .jl-vm-split):focus-visible { outline: none; }

/* What went wrong */
.jl-vm-problem { --jl-vm-tone: var(--jl-vm-danger); flex: 0 0 auto; display: flex; align-items: center; gap: 4px; padding: 6px 8px 6px 4px; border-bottom: 1px solid var(--jl-vm-border); background: color-mix(in srgb, var(--jl-vm-tone) 7%, transparent); }
.jl-vm-problem[data-severity="warn"] { --jl-vm-tone: var(--jl-vm-warn); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-problem-main { flex: 1 1 0; display: flex; align-items: flex-start; gap: 10px; min-width: 0; padding: 5px 8px 5px 10px; border-radius: 8px; }
.jl-vm-problem-main > svg { flex-shrink: 0; margin-top: 2px; color: var(--jl-vm-tone); }
.jl-vm-problem-text { display: grid; min-width: 0; }
.jl-vm-problem-text > strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.jl-vm-problem-text > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); }
.jl-vm-problem-nav { flex-shrink: 0; display: flex; align-items: center; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); white-space: nowrap; }
.jl-vm-problem-nav > .jl-vm-num { margin-right: 4px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-problem-nav .jl-vm-icon { width: 28px; height: 28px; }

/* Tabs */
.jl-vm-tabs { flex: 0 0 auto; display: flex; gap: 2px; min-width: 0; padding: 0 8px; border-bottom: 1px solid var(--jl-vm-border); overflow-x: auto; scrollbar-width: none; }
.jl-vm-tabs::-webkit-scrollbar { display: none; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 42px; padding: 0 8px; flex-shrink: 0; color: var(--jl-vm-muted); font-weight: 500; white-space: nowrap; transition: color 120ms ease; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tab[aria-selected="true"] { color: var(--jl-vm-text); }
.jl-vm-tab[aria-selected="true"]::after { content: ""; position: absolute; right: 8px; bottom: 0; left: 8px; height: 2px; border-radius: 2px 2px 0 0; background: var(--jl-vm-accent); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tab:focus-visible { outline-offset: -3px; border-radius: 8px; }
.jl-vm-tab-count { color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); font-weight: 400; }
.jl-vm-tabs[data-variant="small"] { padding: 0; border: 0; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tabs[data-variant="small"] .jl-vm-tab { height: 34px; }

.jl-vm-panel-content { flex: 1 1 0; display: flex; flex-direction: column; min-height: 0; }
.jl-vm-panel-body { flex: 1 1 0; display: flex; flex-direction: column; min-height: 0; }

.jl-vm-toolbar { flex: 0 0 auto; display: flex; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--jl-vm-border); }
.jl-vm-search { flex: 1 1 0; display: flex; align-items: center; gap: 7px; min-width: 0; height: 32px; padding: 0 6px 0 10px; border: 1px solid var(--jl-vm-border); border-radius: 8px; color: var(--jl-vm-muted); cursor: text; }
.jl-vm-search:focus-within { border-color: var(--jl-vm-accent); }
.jl-vm-search > svg { flex-shrink: 0; }
/* The field around it carries the focus ring. */
:is(.jl-vm-modal, .jl-vm-root) :is(.jl-vm-search input, .jl-vm-composer textarea):focus-visible { outline: none; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-search input { flex: 1 1 0; width: 0; min-width: 0; height: 100%; padding: 0; border: 0; background: none; color: var(--jl-vm-text); outline: none; }
.jl-vm-search input::placeholder, .jl-vm-composer textarea::placeholder, .jl-vm-input::placeholder { color: var(--jl-vm-muted); opacity: 1; }
.jl-vm-step-filter { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 10px; border-bottom: 1px solid var(--jl-vm-border); }
@media (hover: hover) and (pointer: fine) {
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-tab:hover { color: var(--jl-vm-text); }
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-problem-main:hover { background: color-mix(in srgb, var(--jl-vm-tone) 8%, transparent); }
}
`;
