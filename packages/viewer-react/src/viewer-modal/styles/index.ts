import { detailsStyles } from "./details";
import { headerStyles } from "./header";
import { inspectorStyles } from "./inspector";
import { layoutStyles } from "./layout";
import { menuStyles } from "./menu";
import { panelStyles } from "./panel";
import { playerStyles } from "./player";
import { shellStyles } from "./shell";
import { streamStyles } from "./stream";
import { timelineStyles } from "./timeline";
import { tooltipStyles } from "./tooltip";
import { voiceStyles } from "./voice";

export const VIEWER_MODAL_STYLE_ID = "jl-viewer-modal-styles";

// Cascade order: tokens and shared controls, each part of the viewer, then the layout overrides.
export const viewerModalStyles = [
  shellStyles,
  headerStyles,
  playerStyles,
  timelineStyles,
  panelStyles,
  streamStyles,
  inspectorStyles,
  detailsStyles,
  voiceStyles,
  menuStyles,
  layoutStyles,
  tooltipStyles
].join("\n");
