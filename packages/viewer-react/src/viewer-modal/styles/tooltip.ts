// The single tooltip rendered by ViewerTooltipLayer (tooltip-layer.tsx).
export const tooltipStyles = `
.jl-vm-tip { position: absolute; z-index: 95; max-width: min(320px, 80%); padding: 5px 9px; border-radius: 7px; background: var(--jl-vm-text); color: var(--jl-vm-bg); font-size: var(--jl-vm-fs-small); font-weight: 500; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none; opacity: 0; transform: scale(0.97); transition: opacity 100ms ease, transform 100ms ease; }
.jl-vm-tip[data-visible="true"] { opacity: 1; transform: none; }
.jl-vm-tip[data-visible="false"] { visibility: hidden; transition: none; }
@media (prefers-reduced-motion: reduce) { .jl-vm-tip { transition: none; } }
`;
