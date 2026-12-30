// What someone said while recording: the strip on the timeline, the subtitles, the rows and the
// transcript.
export const voiceStyles = `
.jl-vm-tl-voice { position: relative; display: block; height: 17px; margin-top: 5px; overflow: hidden; }
.jl-vm-tl-voice[data-heard="false"] { opacity: 0.4; }
.jl-vm-tl-voice .jl-vm-tl-layer { line-height: 0; }
.jl-vm-tl-voice .jl-vm-tl-layer[data-layer="played"] { clip-path: inset(0 calc(100% - var(--jl-vm-progress)) 0 0); }
.jl-vm-tl-voice path { fill: color-mix(in srgb, var(--jl-vm-muted) 72%, transparent); }
.jl-vm-tl-voice .jl-vm-tl-layer[data-layer="played"] path { fill: var(--jl-vm-accent); }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-voice { height: 18px; margin-top: 6px; border-top: 1px solid var(--jl-vm-border); }
.jl-vm-tl[data-lanes="true"] .jl-vm-tl-voice + .jl-vm-tl-lanes { margin-top: 0; }
.jl-vm-tl-tip-said { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }

/* Subtitles, as large as the picture asks for. The lines come short enough for two rows. */
.jl-vm-caption { position: absolute; inset: auto 0 max(3%, 10px); z-index: 1; display: flex; justify-content: center; pointer-events: none; font-size: clamp(12px, min(100cqw, 100cqh * var(--jl-vm-ratio)) * 0.023, 32px); transition: transform 180ms ease; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-caption > p { box-sizing: content-box; width: fit-content; max-width: min(88%, 25.6em); padding: 0.28em 0.7em 0.32em; border-radius: 0.35em; background: #111214; color: #fff; font-weight: 500; line-height: 1.36; text-align: center; text-wrap: balance; overflow-wrap: anywhere; }
.jl-vm-caption > p > span { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
/* Full screen: above the controls while those show. 24px of them is only shade. */
.jl-vm-player[data-fullscreen="true"]:is([data-controls="visible"], :has(.jl-vm-controls:focus-within)) .jl-vm-caption { transform: translateY(calc(-1 * max(0px, var(--jl-vm-controls-height, 0px) - 24px - (100cqh - min(100cqh, 100cqw / var(--jl-vm-ratio))) / 2))); }

/* With two more buttons the bar gives up the volume slider first, then the total time. */
.jl-vm-player[data-voice="true"] .jl-vm-controls { container: jl-controls / inline-size; }
@container jl-controls (max-width: 640px) { .jl-vm-bar .jl-vm-volume-range { display: none; } }
@container jl-controls (max-width: 540px) {
  .jl-vm-bar { flex-wrap: wrap; }
  .jl-vm-clock > span { display: none; }
}

/* Transcript is the sixth tab beside Comments; closer together, the panel still holds them all. */
.jl-vm-tabs:has(> :nth-child(6)) { gap: 0; padding: 0 6px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-tabs:has(> :nth-child(6)) > .jl-vm-tab { gap: 3px; padding: 0 5px; }
.jl-vm-tabs:has(> :nth-child(6)) > .jl-vm-tab::after { right: 5px; left: 5px; }
@container jl-viewer (min-width: 901px) and (max-width: 1300px) {
  .jl-vm-tabs:has(> :nth-child(6)) { padding: 0 4px; }
  :is(.jl-vm-modal, .jl-vm-root) .jl-vm-tabs:has(> :nth-child(6)) > .jl-vm-tab { padding: 0 4px; }
  .jl-vm-tabs:has(> :nth-child(6)) .jl-vm-tab-count { display: none; }
}

/* Among the events: words, not something that happened. */
/* Their height is known once they are on screen; the browser then holds what is being read in place. */
.jl-vm-list[data-voice="true"] { overflow-anchor: auto; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-row-said { height: auto; min-height: 36px; align-items: flex-start; }
.jl-vm-row-said > .jl-vm-row-time { line-height: 36px; }
.jl-vm-row-said > .jl-vm-row-icon { align-self: stretch; height: auto; place-items: start center; padding-top: 10.5px; }
.jl-vm-row-said-text { flex: 1 1 0; min-width: 0; padding: calc((36px - 1lh) / 2) 0; overflow-wrap: anywhere; text-wrap: pretty; }
.jl-vm-row.jl-vm-row-said[data-nested="true"] { color: inherit; }
.jl-vm-row-said[data-nested="true"] > .jl-vm-row-icon::before { height: 8px; }
.jl-vm-row-said:has(+ .jl-vm-row[data-nested="true"]) > .jl-vm-row-icon::after { top: 28px; }

/* The transcript reads as text. */
.jl-vm-stream-transcript { flex-direction: column; }
.jl-vm-transcript-banner { flex: 0 0 auto; border-bottom: 1px solid var(--jl-vm-border); background: var(--jl-vm-bg); padding: 8px 12px; font-size: var(--jl-vm-fs-small); }
.jl-vm-transcript-banner-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.jl-vm-transcript-banner-meta { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--jl-vm-muted); }
.jl-vm-transcript-banner-status { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; color: var(--jl-vm-text); }
.jl-vm-transcript-banner-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-transcript-select { height: 26px; padding: 0 8px; border: 1px solid var(--jl-vm-border-strong); border-radius: 6px; background: var(--jl-vm-bg); color: var(--jl-vm-text); font-size: var(--jl-vm-fs-small); font-weight: 500; cursor: pointer; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-transcript-btn { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px; border: 1px solid var(--jl-vm-border-strong); border-radius: 6px; background: var(--jl-vm-bg); color: var(--jl-vm-text); font-size: var(--jl-vm-fs-small); font-weight: 500; transition: background 120ms ease, border-color 120ms ease; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-transcript-btn:hover:not(:disabled) { background: var(--jl-vm-hover); }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-transcript-btn-primary { border-color: var(--jl-vm-accent); background: var(--jl-vm-accent); color: #fff; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-transcript-btn-primary:hover:not(:disabled) { opacity: 0.92; background: var(--jl-vm-accent); color: #fff; }
.jl-vm-transcript-progress { display: grid; gap: 4px; margin-top: 6px; }
.jl-vm-transcript-progress-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--jl-vm-muted); }
.jl-vm-transcript-progress-track { height: 4px; overflow: hidden; border-radius: 999px; background: var(--jl-vm-selected); }
.jl-vm-transcript-progress-fill { height: 100%; border-radius: 999px; background: var(--jl-vm-accent); transition: width 200ms ease; }
.jl-vm-transcript-note { margin: 6px 0 0; color: var(--jl-vm-muted); line-height: 1.4; }
.jl-vm-transcript-error { margin: 6px 0 0; color: var(--jl-vm-error, #e5484d); line-height: 1.4; }
.jl-vm-transcript { padding: 8px 8px 24px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-line { position: relative; display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 4px 10px 4px 12px; border-radius: 7px; font-size: calc(13.25px * var(--jl-font-scale, 1)); line-height: 1.55; content-visibility: auto; contain-intrinsic-size: auto 29px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-line[data-after-pause="true"] { margin-top: 14px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-line:focus-visible { outline-offset: -2px; }
.jl-vm-line-time { flex: 0 0 auto; min-width: 34px; color: var(--jl-vm-muted); font-size: var(--jl-vm-fs-small); }
.jl-vm-line-text { flex: 1 1 0; min-width: 0; overflow-wrap: anywhere; text-wrap: pretty; }
.jl-vm-line mark { border-radius: 3px; background: var(--jl-vm-border-strong); color: inherit; }
.jl-vm-line[data-active="true"] { background: var(--jl-vm-selected); }
.jl-vm-line[data-active="true"] .jl-vm-line-time { color: var(--jl-vm-accent); font-weight: 600; }
.jl-vm-line[data-active="true"]::before { content: ""; position: absolute; top: 7px; bottom: 7px; left: 0; width: 3px; border-radius: 3px; background: var(--jl-vm-accent); }
@media (hover: hover) and (pointer: fine) {
  .jl-vm-line:not([data-active="true"]):hover { background: var(--jl-vm-hover); }
}
@media (prefers-reduced-motion: reduce) { .jl-vm-caption { transition: none; } }
`;
