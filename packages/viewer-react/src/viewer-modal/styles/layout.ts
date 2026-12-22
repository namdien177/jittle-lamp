// Narrow and portrait viewers stack the panel under the video; the run view splits the two.
export const layoutStyles = `
@container jl-viewer (max-width: 900px) or (max-aspect-ratio: 1/1) {
  .jl-vm-body { flex-direction: column; }
  .jl-vm-body > .jl-vm-player { flex: 0 0 auto; height: min(62.5cqw + 72px, 52cqh); }
  .jl-vm-body > .jl-vm-player:only-child { flex: 1 1 0; height: auto; }
  .jl-vm-body > .jl-vm-panel { flex: 1 1 0; width: 100%; border-top: 1px solid var(--jl-vm-border); border-left: 0; }
  .jl-vm-body > .jl-vm-panel > .jl-vm-resizer { display: none; }
}
/* Touch gets full-size targets. */
@media (pointer: coarse) {
  :is(.jl-vm-modal, .jl-vm-root) :is(.jl-vm-icon, .jl-vm-back, .jl-vm-btn, .jl-vm-toggle, .jl-vm-search, .jl-vm-select > select, .jl-vm-rate) { min-width: 40px; height: 40px; }
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-menu-item { min-height: 44px; }
}
.jl-vm-root.jl-vm-drawer-pane { height: 100%; }
.jl-vm-drawer-pane > .jl-vm-panel { flex: 1 1 0; width: 100%; border: 0; }
.jl-vm-root[data-embedded="true"] .jl-vm-stage { margin: 12px 14px 4px; }
.jl-vm-root[data-embedded="true"] .jl-vm-controls { padding: 0 14px 8px; }
`;
