// Three bands in one track: pins above the rail, the rail, marks below it. The range input covers
// the rail and the marks; the pins stay clickable above it.
export const timelineStyles = `
.jl-vm-tl { --jl-vm-pin-band: 18px; display: flex; align-items: flex-start; gap: 10px; }
/* Comments get their own row, so one about a problem never covers the problem's flag. */
.jl-vm-tl[data-comments="true"] { --jl-vm-pin-band: 34px; }
.jl-vm-tl[data-comments="true"] .jl-vm-tl-pin[data-kind="problem"] { top: 16px; }
.jl-vm-tl-track { position: relative; flex: 1 1 0; min-width: 0; padding-top: var(--jl-vm-pin-band); }
.jl-vm-tl-rail { position: relative; display: block; height: 6px; }
.jl-vm-tl-layer { position: absolute; inset: 0; }
.jl-vm-tl-layer[data-layer="played"] { clip-path: inset(0 calc(100% - var(--jl-vm-progress)) 0 0 round 3px); }
.jl-vm-tl-seg { position: absolute; top: 0; height: 100%; border-radius: 3px; background: var(--jl-vm-border-strong); }
.jl-vm-tl-seg + .jl-vm-tl-seg { border-left: 2px solid var(--jl-vm-stage); }
.jl-vm-tl-layer[data-layer="played"] .jl-vm-tl-seg { background: var(--jl-vm-accent); }
.jl-vm-tl-seg[data-status="failed"] { background: color-mix(in srgb, var(--jl-vm-danger) 42%, var(--jl-vm-border-strong)); }
.jl-vm-tl-layer[data-layer="played"] .jl-vm-tl-seg[data-status="failed"] { background: var(--jl-vm-danger); }
.jl-vm-tl-seg[data-status="blocked"] { background: color-mix(in srgb, var(--jl-vm-warn) 42%, var(--jl-vm-border-strong)); }
.jl-vm-tl-seg[data-active="true"] { box-shadow: 0 0 0 1px var(--jl-vm-text); }

.jl-vm-tl-lanes { position: relative; display: block; height: 16px; margin-top: 3px; }
.jl-vm-tl-lane { position: absolute; inset: 0; }
.jl-vm-tl-mark { position: absolute; }
.jl-vm-tl-mark[data-lane="actions"] { top: 1px; width: 2px; height: 7px; margin-left: -1px; border-radius: 1px; background: var(--jl-vm-soft); }
.jl-vm-tl-mark[data-lane="network"] { top: 11px; height: 3px; min-width: 2px; border-radius: 2px; background: var(--jl-vm-border-strong); }
.jl-vm-tl-mark[data-lane="console"] { top: 11px; width: 3px; height: 3px; border-radius: 2px; background: var(--jl-vm-border-strong); }
.jl-vm-tl-mark[data-severity="warn"] { background: var(--jl-vm-warn); }
.jl-vm-tl-mark[data-severity="error"] { background: var(--jl-vm-danger); }
.jl-vm-tl-marker { position: absolute; top: 0; margin-left: -5px; color: var(--jl-vm-accent); line-height: 0; }
.jl-vm-tl[data-lanes="false"] .jl-vm-tl-marker { display: none; }

/* Lanes: the same marks, one row per kind. */
.jl-vm-tl-labels { display: grid; flex: 0 0 auto; margin-top: calc(var(--jl-vm-pin-band) + 12px); color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); line-height: 18px; }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-lanes { height: auto; margin-top: 6px; }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-lane { position: relative; inset: auto; display: block; height: 18px; border-top: 1px solid var(--jl-vm-border); }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-mark { top: 5px; height: 8px; }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-mark:is([data-lane="network"], [data-lane="console"]) { top: 7px; height: 4px; background: var(--jl-vm-muted); }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-mark[data-severity="warn"] { background: var(--jl-vm-warn); }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-mark[data-severity="error"] { background: var(--jl-vm-danger); }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-marker { top: 3px; }

.jl-vm-tl-head { position: absolute; top: calc(var(--jl-vm-pin-band) - 4px); bottom: 0; left: var(--jl-vm-progress); width: 2px; margin-left: -1px; border-radius: 2px; background: var(--jl-vm-accent); pointer-events: none; }
.jl-vm-tl-head::before { content: ""; position: absolute; top: 0; left: 50%; width: 14px; height: 14px; border: 3px solid var(--jl-vm-stage); border-radius: 999px; background: var(--jl-vm-accent); transform: translateX(-50%); }
.jl-vm-tl-input { appearance: none; position: absolute; inset: calc(var(--jl-vm-pin-band) - 6px) 0 0; z-index: 1; width: 100%; height: auto; opacity: 0; cursor: pointer; }
.jl-vm-tl-track:has(.jl-vm-tl-input:focus-visible) .jl-vm-tl-head::before { outline: 2px solid var(--jl-vm-accent); outline-offset: 1px; }

.jl-vm-tl-pins { position: absolute; inset: 0 0 auto; z-index: 2; height: 0; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tl-pin { position: absolute; top: 0; display: grid; place-items: center; width: 20px; height: 16px; margin-left: -10px; }
.jl-vm-tl-pin[data-kind="problem"]::before { content: ""; width: 9px; height: 9px; border-radius: 2px 2px 2px 0; background: var(--jl-vm-danger); transform: rotate(-45deg); }
.jl-vm-tl-pin[data-kind="problem"][data-severity="warn"]::before { background: var(--jl-vm-warn); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tl-pin[data-kind="comment"] { color: var(--jl-vm-soft); }

.jl-vm-tl-tip { position: absolute; bottom: calc(100% + 4px); z-index: 5; display: grid; gap: 1px; width: max-content; max-width: 320px; padding: 6px 10px; border-radius: 8px; background: var(--jl-vm-text); color: var(--jl-vm-bg); font-size: var(--jl-vm-fs-small); transform: translateX(-50%); pointer-events: none; }
.jl-vm-tl-tip[data-edge="start"] { transform: translateX(-12px); }
.jl-vm-tl-tip[data-edge="end"] { transform: translateX(calc(-100% + 12px)); }
.jl-vm-tl-tip-time { font-weight: 600; font-variant-numeric: tabular-nums; }
.jl-vm-tl-tip-line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.8; }
.jl-vm-tl-tip-line[data-severity="error"] { font-weight: 600; opacity: 1; }
@media (hover: none) { .jl-vm-tl-tip { display: none; } }
`;
