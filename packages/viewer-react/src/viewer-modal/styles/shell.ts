// Tokens and the frame. Green says where you are and what to press; red and amber say what went
// wrong. Nothing else carries colour.
export const shellStyles = `
.jl-vm-modal, .jl-vm-root {
  --jl-vm-bg: #0f1012;
  --jl-vm-raised: #17181b;
  --jl-vm-hover: #1a1b1f;
  --jl-vm-selected: #212227;
  --jl-vm-stage: #0a0b0c;
  --jl-vm-text: #eeeff1;
  --jl-vm-soft: #b4b7be;
  --jl-vm-muted: #8b8f98;
  --jl-vm-border: #24252a;
  --jl-vm-border-strong: #34353c;
  --jl-vm-accent: #22c55e;
  --jl-vm-accent-on: #06120a;
  --jl-vm-warn: #e5a13a;
  --jl-vm-danger: #f0505c;
  --jl-vm-shadow: 0 16px 48px -12px rgba(0, 0, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.3);
  --jl-vm-ease: cubic-bezier(0.23, 1, 0.32, 1);
  --jl-vm-mono: "Geist Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --jl-vm-fs: calc(12.25px * var(--jl-font-scale, 1));
  --jl-vm-fs-small: calc(10.75px * var(--jl-font-scale, 1));
  color-scheme: dark;
  position: relative;
  container: jl-viewer / size;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100dvh;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  background: var(--jl-vm-bg);
  color: var(--jl-vm-text);
  font-family: var(--font-sans, "Inter Variable", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif);
  font-size: var(--jl-vm-fs);
  line-height: 1.45;
  text-align: left;
}

:is(.jl-vm-modal, .jl-vm-root)[data-jl-theme="light"] {
  --jl-vm-bg: #ffffff;
  --jl-vm-raised: #ffffff;
  --jl-vm-hover: #f5f5f7;
  --jl-vm-selected: #ededf0;
  --jl-vm-stage: #f3f3f5;
  --jl-vm-text: #1c1d21;
  --jl-vm-soft: #4b4e55;
  --jl-vm-muted: #696d76;
  --jl-vm-border: #e7e7ea;
  --jl-vm-border-strong: #d3d3d9;
  --jl-vm-accent: #178a42;
  --jl-vm-accent-on: #ffffff;
  --jl-vm-warn: #a86400;
  --jl-vm-danger: #d0293a;
  --jl-vm-shadow: 0 16px 48px -12px rgba(20, 22, 28, 0.22), 0 2px 8px rgba(20, 22, 28, 0.08);
  color-scheme: light;
}

.jl-vm-modal *, .jl-vm-root * { box-sizing: border-box; }
.jl-vm-num { font-variant-numeric: tabular-nums; }

.jl-vm-overlay {
  position: fixed;
  inset: 0;
  z-index: 800;
  display: grid;
  place-items: center;
  padding: 4vh 4vw;
  background: rgba(8, 9, 11, 0.5);
}
.jl-vm-modal { width: min(92vw, 1680px); height: 92vh; border: 1px solid var(--jl-vm-border-strong); border-radius: 14px; box-shadow: var(--jl-vm-shadow); }

.jl-vm-body { flex: 1 1 0; display: flex; min-width: 0; min-height: 0; }

:is(.jl-vm-modal, .jl-vm-root) :is(button, input, textarea, select) { font: inherit; color: inherit; margin: 0; }
:is(.jl-vm-modal, .jl-vm-root) button { appearance: none; border: 0; background: none; padding: 0; cursor: pointer; text-align: inherit; }
:is(.jl-vm-modal, .jl-vm-root) button:disabled { cursor: default; opacity: 0.4; }
:is(.jl-vm-modal, .jl-vm-root) :is(button, a, input, textarea, select, summary, [tabindex="0"]):focus-visible { outline: 2px solid var(--jl-vm-accent); outline-offset: 1px; }
:is(.jl-vm-modal, .jl-vm-root) :is(h1, h2, h3, p, dl, dd) { margin: 0; }
:is(.jl-vm-modal, .jl-vm-root) kbd {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid var(--jl-vm-border-strong);
  border-radius: 5px;
  color: var(--jl-vm-muted);
  font-family: inherit;
  font-size: var(--jl-vm-fs-small);
}

/* Buttons */
.jl-vm-btn, .jl-vm-icon, .jl-vm-text-btn, .jl-vm-toggle, .jl-vm-back, .jl-vm-rate, .jl-vm-play, .jl-vm-send, .jl-vm-start button {
  transition: transform 140ms var(--jl-vm-ease), background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
:is(.jl-vm-btn, .jl-vm-icon, .jl-vm-text-btn, .jl-vm-toggle, .jl-vm-back, .jl-vm-rate, .jl-vm-play, .jl-vm-send, .jl-vm-start button):active:not(:disabled) { transform: scale(0.97); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 12px;
  flex-shrink: 0;
  border: 1px solid var(--jl-vm-border-strong);
  border-radius: 8px;
  color: var(--jl-vm-text);
  font-weight: 500;
  white-space: nowrap;
}
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-btn[data-primary="true"] { border-color: transparent; background: var(--jl-vm-accent); color: var(--jl-vm-accent-on); }
:is(.jl-vm-modal, .jl-vm-root) :is(.jl-vm-icon, .jl-vm-back) {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: var(--jl-vm-muted);
}
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-icon[data-active="true"] { color: var(--jl-vm-accent); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-text-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  flex-shrink: 0;
  border-radius: 7px;
  color: var(--jl-vm-soft);
  font-weight: 500;
}
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  flex-shrink: 0;
  border: 1px solid var(--jl-vm-border);
  border-radius: 8px;
  color: var(--jl-vm-muted);
  font-weight: 500;
}
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-toggle[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--jl-vm-accent) 45%, transparent);
  background: color-mix(in srgb, var(--jl-vm-accent) 10%, transparent);
  color: var(--jl-vm-accent);
}
.jl-vm-input, .jl-vm-select > select {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--jl-vm-border);
  border-radius: 8px;
  background: var(--jl-vm-bg);
}
.jl-vm-select { position: relative; flex: 0 1 auto; min-width: 0; color: var(--jl-vm-muted); }
.jl-vm-select > select { appearance: none; width: 100%; max-width: 150px; padding-right: 28px; color: inherit; font-weight: 500; cursor: pointer; text-overflow: ellipsis; }
.jl-vm-select > svg { position: absolute; top: calc(50% - 6px); right: 9px; pointer-events: none; }
.jl-vm-select > select[data-active="true"] { border-color: color-mix(in srgb, var(--jl-vm-accent) 45%, transparent); color: var(--jl-vm-accent); }

@media (hover: hover) and (pointer: fine) {
  :is(.jl-vm-modal, .jl-vm-root) :is(.jl-vm-icon, .jl-vm-back, .jl-vm-text-btn, .jl-vm-btn, .jl-vm-toggle, .jl-vm-rate):hover:not(:disabled) { background: var(--jl-vm-hover); color: var(--jl-vm-text); }
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-btn[data-primary="true"]:hover:not(:disabled) { background: color-mix(in srgb, var(--jl-vm-accent) 88%, var(--jl-vm-text)); color: var(--jl-vm-accent-on); }
}
@media (prefers-reduced-motion: reduce) {
  :is(.jl-vm-modal, .jl-vm-root) button:active:not(:disabled) { transform: none; }
}
`;
