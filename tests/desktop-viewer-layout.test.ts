import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { evidenceRowHeight } from "../packages/viewer-react/src/viewer-modal/row-window";
import { viewerModalStyles as css } from "../packages/viewer-react/src/viewer-modal/styles";

function readViewerSource(name: string): string {
  return readFileSync(new URL(`../packages/viewer-react/src/viewer-modal/${name}`, import.meta.url), "utf8");
}

describe("viewer layout CSS", () => {
  test("the page fills its host and the modal covers most of the window", () => {
    expect(css).toMatch(/\.jl-vm-modal, \.jl-vm-root \{[\s\S]*?width: 100%;/);
    expect(css).toContain(".jl-vm-modal { width: min(92vw, 1680px); height: 92vh;");
  });

  test("the panel stacks under the video in narrow and portrait viewers, by the viewer's own size", () => {
    expect(css).toContain("container: jl-viewer / size;");
    expect(css).toMatch(/@container jl-viewer \(max-width: 900px\) or \(max-aspect-ratio: 1\/1\) \{\s*\.jl-vm-body \{ flex-direction: column; \}/);
  });

  test("the video keeps the recording's shape and is never cropped", () => {
    expect(css).toContain("width: min(100cqw, 100cqh * var(--jl-vm-ratio));");
    expect(css).toMatch(/\.vjs-tech \{[^}]*object-fit: contain;/);
  });

  test("a stream row is as tall as the windowing code expects", () => {
    expect(css).toMatch(new RegExp(`\\.jl-vm-row \\{[^}]*height: ${evidenceRowHeight}px;`));
  });

  test("long row labels are cut off instead of widening the panel", () => {
    expect(css).toMatch(/\.jl-vm-row-label \{ min-width: 0; overflow: hidden; text-overflow: ellipsis;/);
  });

  test("touch screens get larger targets and motion stops on request", () => {
    expect(css).toContain("@media (pointer: coarse)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});

describe("viewer player", () => {
  const frame = readViewerSource("player-frame.tsx");

  test("full screen takes the player with its controls, not the bare video", () => {
    expect(readViewerSource("fullscreen.ts")).toContain("requestFullscreen");
    expect(frame).toContain("useFullscreen(");
    expect(css).toMatch(/\.jl-vm-player\[data-fullscreen="true"\]\[data-controls="hidden"\]/);
  });

  test("the plain player loads metadata first and leaves video.js to streaming sources", () => {
    const player = readViewerSource("video-player.tsx");
    expect(player).toContain('preload="metadata"');
    expect(player).toContain("lazy(");
    expect(player).not.toMatch(/import .* from "video\.js"/);
  });
});
