// The Comments and Info tabs.
export const detailsStyles = `
.jl-vm-comments { flex: 1 1 0; display: flex; flex-direction: column; min-height: 0; }
.jl-vm-comment-list { flex: 1 1 0; min-height: 0; padding: 16px; overflow: auto; overscroll-behavior: contain; }
.jl-vm-comment { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 10px; }
.jl-vm-comment + .jl-vm-comment { margin-top: 18px; }
.jl-vm-avatar { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 999px; background: var(--jl-vm-selected); color: var(--jl-vm-soft); font-size: calc(10px * var(--jl-font-scale, 1)); font-weight: 600; }
.jl-vm-comment header { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.jl-vm-comment header > strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.jl-vm-comment time { flex-shrink: 0; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); }
.jl-vm-comment p { margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-time-link { display: inline; border-radius: 4px; color: var(--jl-vm-accent); font-weight: 600; }

.jl-vm-composer { flex: 0 0 auto; margin: 0 12px 12px; padding: 4px; border: 1px solid var(--jl-vm-border-strong); border-radius: 12px; background: var(--jl-vm-raised); }
.jl-vm-composer:focus-within { border-color: var(--jl-vm-accent); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-composer textarea { display: block; width: 100%; min-height: 48px; max-height: 180px; padding: 8px 10px; border: 0; background: none; outline: none; resize: none; field-sizing: content; }
.jl-vm-composer-bar { display: flex; align-items: center; justify-content: space-between; padding: 4px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-composer .jl-vm-toggle { height: 28px; padding: 0 9px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-send { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 999px; background: var(--jl-vm-accent); color: var(--jl-vm-accent-on); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-send:disabled { background: var(--jl-vm-selected); color: var(--jl-vm-muted); opacity: 1; }

.jl-vm-info { flex: 1 1 0; min-height: 0; padding: 18px 16px 24px; overflow: auto; overscroll-behavior: contain; }
.jl-vm-info > * + * { margin-top: 24px; }
.jl-vm-facts > div { display: grid; grid-template-columns: minmax(96px, 34%) minmax(0, 1fr); gap: 12px; padding: 3px 0; }
.jl-vm-facts dt { color: var(--jl-vm-muted); }
.jl-vm-facts dd { overflow-wrap: anywhere; }
.jl-vm-facts a { color: inherit; text-decoration: underline; text-decoration-color: var(--jl-vm-border-strong); text-underline-offset: 3px; }
.jl-vm-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.jl-vm-tag { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 11px 0 9px; border: 1px solid var(--jl-vm-border-strong); border-radius: 999px; white-space: nowrap; }
.jl-vm-tag-dot { flex: 0 0 auto; width: 8px; height: 8px; border-radius: 999px; }
`;
