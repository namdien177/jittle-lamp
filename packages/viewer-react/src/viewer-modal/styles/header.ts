export const headerStyles = `
.jl-vm-header {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding: 0 12px;
  border-bottom: 1px solid var(--jl-vm-border);
}
.jl-vm-neighbours { flex: 0 0 auto; display: flex; margin-right: 4px; }
.jl-vm-heading { flex: 1 1 0; display: flex; align-items: baseline; gap: 10px; min-width: 0; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(13.25px * var(--jl-font-scale, 1)); font-weight: 600; letter-spacing: -0.005em; line-height: 1.4; }
.jl-vm-title-meta { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--jl-vm-muted); }
.jl-vm-actions { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; }
@container jl-viewer (max-width: 900px) {
  .jl-vm-title-meta { display: none; }
}
@container jl-viewer (max-width: 560px) {
  .jl-vm-actions .jl-vm-btn { width: 32px; padding: 0; justify-content: center; }
  .jl-vm-actions .jl-vm-btn-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
}
`;
