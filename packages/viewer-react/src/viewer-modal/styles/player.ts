export const playerStyles = `
.jl-vm-player { flex: 1 1 0; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--jl-vm-stage); }
.jl-vm-stage { flex: 1 1 0; display: grid; place-items: center; min-height: 0; margin: 20px 24px 8px; container: jl-stage / size; }

/* The frame is as large as the stage allows in the recording's own shape. */
.jl-vm-frame {
  position: relative;
  width: min(100cqw, 100cqh * var(--jl-vm-ratio));
  aspect-ratio: var(--jl-vm-ratio);
  overflow: hidden;
  border-radius: 8px;
  background: var(--jl-vm-bg);
  box-shadow: 0 0 0 1px var(--jl-vm-border), 0 12px 40px -16px rgba(0, 0, 0, 0.28);
}
.jl-vm-video-host, .jl-vm-frame .video-js { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: inherit; }
.jl-vm-frame .vjs-tech { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: contain; background: transparent; }
/* The viewer ships its own controls, so every native video.js one stays hidden (evidence-web
   imports the video-js.css skin globally). */
.jl-vm-frame .video-js :is(.vjs-control-bar, .vjs-big-play-button, .vjs-text-track-settings) { display: none !important; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-surface { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; }

.jl-vm-start { position: absolute; inset: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; align-content: center; gap: 10px; background: rgba(10, 11, 13, 0.34); pointer-events: none; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-start button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  padding: 0 18px;
  border-radius: 10px;
  font-size: calc(13.25px * var(--jl-font-scale, 1));
  font-weight: 600;
  box-shadow: 0 8px 24px -8px rgba(0, 0, 0, 0.5);
  pointer-events: auto;
}
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-start-play { background: #fff; color: #16171a; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-start-problem { background: #16171a; color: #fff; }
.jl-vm-start-problem .jl-vm-num { color: #ff8d95; }

.jl-vm-controls { flex: 0 0 auto; padding: 0 24px 12px; }
.jl-vm-bar { display: flex; align-items: center; gap: 2px; min-width: 0; margin-top: 4px; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-play { display: inline-grid; place-items: center; flex-shrink: 0; width: 36px; height: 36px; margin-right: 4px; border-radius: 999px; background: var(--jl-vm-text); color: var(--jl-vm-bg); }
.jl-vm-clock { flex-shrink: 0; margin: 0 8px; font-weight: 500; white-space: nowrap; }
.jl-vm-clock > span { color: var(--jl-vm-muted); font-weight: 400; }
.jl-vm-bar-end { display: flex; align-items: center; gap: 2px; flex-shrink: 0; margin-left: auto; }
:is(.jl-vm-modal, .jl-vm-root) .jl-vm-rate { height: 32px; min-width: 40px; padding: 0 8px; border-radius: 8px; color: var(--jl-vm-soft); font-weight: 500; text-align: center; }
.jl-vm-volume { display: inline-flex; align-items: center; }
.jl-vm-volume-range { appearance: none; width: 64px; height: 20px; margin: 0 8px 0 2px; background: none; cursor: pointer; }
.jl-vm-volume-range::-webkit-slider-runnable-track { height: 3px; border-radius: 3px; background: linear-gradient(to right, var(--jl-vm-soft) var(--jl-vm-volume), var(--jl-vm-border-strong) var(--jl-vm-volume)); }
.jl-vm-volume-range::-webkit-slider-thumb { appearance: none; width: 11px; height: 11px; margin-top: -4px; border-radius: 999px; background: var(--jl-vm-text); }
.jl-vm-volume-range::-moz-range-track { height: 3px; border-radius: 3px; background: linear-gradient(to right, var(--jl-vm-soft) var(--jl-vm-volume), var(--jl-vm-border-strong) var(--jl-vm-volume)); }
.jl-vm-volume-range::-moz-range-thumb { width: 11px; height: 11px; border: 0; border-radius: 999px; background: var(--jl-vm-text); }

.jl-vm-step-caption { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; margin-left: 6px; }
.jl-vm-step-caption-index { flex-shrink: 0; font-weight: 500; }
.jl-vm-step-caption[data-status="failed"] .jl-vm-step-caption-index { color: var(--jl-vm-danger); }
.jl-vm-step-caption[data-status="blocked"] .jl-vm-step-caption-index { color: var(--jl-vm-warn); }
.jl-vm-step-caption-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--jl-vm-muted); }

/* Full screen: the video fills the screen and the controls float over its lower edge. */
.jl-vm-player[data-fullscreen="true"] {
  --jl-vm-text: #fff;
  --jl-vm-bg: #111214;
  --jl-vm-soft: rgba(255, 255, 255, 0.86);
  --jl-vm-muted: rgba(255, 255, 255, 0.64);
  --jl-vm-border: rgba(255, 255, 255, 0.16);
  --jl-vm-border-strong: rgba(255, 255, 255, 0.3);
  --jl-vm-hover: rgba(255, 255, 255, 0.14);
  --jl-vm-accent: #22c55e;
  --jl-vm-danger: #ff6b76;
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
  color: #fff;
}
.jl-vm-player[data-fullscreen="true"] .jl-vm-stage { margin: 0; }
.jl-vm-player[data-fullscreen="true"] .jl-vm-frame { border-radius: 0; box-shadow: none; background: #000; }
.jl-vm-player[data-fullscreen="true"] .jl-vm-controls { position: absolute; inset: auto 0 0; z-index: 3; padding: 32px max(24px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left)); background: linear-gradient(to top, rgba(0, 0, 0, 0.82), rgba(0, 0, 0, 0)); transition: opacity 180ms ease; }
.jl-vm-player[data-fullscreen="true"][data-controls="hidden"] { cursor: none; }
.jl-vm-player[data-fullscreen="true"][data-controls="hidden"] .jl-vm-controls:not(:focus-within) { opacity: 0; pointer-events: none; }

@container jl-viewer (max-width: 900px) {
  .jl-vm-stage { margin: 12px 12px 4px; }
  .jl-vm-controls { padding: 0 12px 8px; }
}
@container jl-viewer (max-width: 640px) {
  .jl-vm-volume-range, .jl-vm-bar .jl-vm-step-caption { display: none; }
}
`;
