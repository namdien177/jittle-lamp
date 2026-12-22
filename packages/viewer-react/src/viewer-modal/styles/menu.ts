// Menus, dialogs and the message after an action.
export const menuStyles = `
.jl-vm-menu { position: relative; display: inline-flex; }
.jl-vm-menu-list { position: absolute; top: calc(100% + 6px); right: 0; z-index: 70; display: grid; min-width: 220px; padding: 5px; border: 1px solid var(--jl-vm-border-strong); border-radius: 11px; background: var(--jl-vm-raised); box-shadow: var(--jl-vm-shadow); transform-origin: top right; transition: opacity 130ms var(--jl-vm-ease), transform 130ms var(--jl-vm-ease); }
@starting-style { .jl-vm-menu-list { opacity: 0; transform: scale(0.97); } }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-menu-item { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 34px; padding: 0 10px; border-radius: 7px; white-space: nowrap; }
.jl-vm-menu-item > svg { flex-shrink: 0; color: var(--jl-vm-muted); }
.jl-vm-menu-item > span:not(.jl-vm-menu-hint, .jl-vm-tag-dot) { flex: 1 1 auto; }
.jl-vm-menu-hint { color: var(--jl-vm-muted); }
.jl-vm-menu-item[data-separated="true"]:not(:first-child) { margin-top: 11px; }
.jl-vm-menu-item[data-separated="true"]:not(:first-child)::before { content: ""; position: absolute; right: 0; left: 0; height: 1px; margin-top: -46px; background: var(--jl-vm-border); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-menu-item:is(:hover, :focus-visible):not(:disabled) { background: var(--jl-vm-selected); outline: none; }
.jl-vm-ctx-menu { position: fixed; right: auto; z-index: 900; min-width: 180px; transform-origin: top left; }
.jl-vm-tag-menu { right: auto; left: 0; transform-origin: top left; }
.jl-vm-tag-options { max-height: 240px; margin-top: 5px; overflow: auto; }
.jl-vm-tag-options .jl-vm-none { padding: 8px 10px; }

.jl-vm-dialog-backdrop { position: absolute; inset: 0; z-index: 80; display: grid; place-items: center; padding: 16px; background: rgba(8, 9, 11, 0.4); }
.jl-vm-dialog { display: grid; gap: 14px; width: min(400px, 100%); padding: 20px; border: 1px solid var(--jl-vm-border-strong); border-radius: 14px; background: var(--jl-vm-raised); box-shadow: var(--jl-vm-shadow); }
:is(.jl-vm-dialog, .jl-vm-sheet) h2 { font-size: calc(14px * var(--jl-font-scale, 1)); font-weight: 600; }
.jl-vm-dialog label { display: grid; gap: 6px; color: var(--jl-vm-soft); }
.jl-vm-dialog .jl-vm-input { height: 36px; color: var(--jl-vm-text); }
.jl-vm-dialog footer { display: flex; justify-content: flex-end; gap: 8px; }

.jl-vm-sheet { width: min(620px, calc(100vw - 32px)); margin: auto; padding: 0; border: 1px solid var(--jl-vm-border-strong); border-radius: 14px; background: var(--jl-vm-raised); color: var(--jl-vm-text); box-shadow: var(--jl-vm-shadow); }
.jl-vm-sheet::backdrop { background: rgba(8, 9, 11, 0.5); }
.jl-vm-sheet-body { padding: 18px 20px 20px; }
.jl-vm-sheet header { display: flex; align-items: center; justify-content: space-between; }
.jl-vm-sheet-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 24px 36px; margin-top: 14px; }
.jl-vm-sheet h3 { margin-bottom: 8px; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs); font-weight: 500; }
.jl-vm-sheet dl > div { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 32px; }
.jl-vm-sheet dd { display: flex; gap: 4px; }
.jl-vm-sheet-switch { display: flex; align-items: center; gap: 9px; margin-top: 20px; color: var(--jl-vm-soft); cursor: pointer; }
.jl-vm-sheet-switch input { width: 16px; height: 16px; accent-color: var(--jl-vm-accent); }

.jl-vm-feedback { position: absolute; bottom: 20px; left: 50%; z-index: 90; display: flex; align-items: center; gap: 8px; max-width: calc(100% - 32px); min-height: 40px; padding: 4px 6px 4px 16px; border-radius: 10px; background: var(--jl-vm-text); color: var(--jl-vm-bg); font-weight: 500; box-shadow: var(--jl-vm-shadow); transform: translateX(-50%); transition: opacity 180ms var(--jl-vm-ease), transform 180ms var(--jl-vm-ease); }
@starting-style { .jl-vm-feedback { opacity: 0; transform: translate(-50%, 8px); } }
.jl-vm-feedback[data-tone="error"] { background: var(--jl-vm-danger); color: #fff; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-feedback .jl-vm-icon { width: 28px; height: 28px; color: inherit; background: none; opacity: 0.7; }
@media (prefers-reduced-motion: reduce) {
  .jl-vm-menu-list, .jl-vm-feedback { transition: opacity 130ms ease; }
}
`;
