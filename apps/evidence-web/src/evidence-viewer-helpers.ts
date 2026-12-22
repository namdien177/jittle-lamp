import type { SessionArchive } from "@jittle-lamp/shared";

const evidenceTitlePrefix = "Jittle Lamp";
const evidenceTitleMaxLength = 80;

export function formatEvidenceDocumentTitle(title: string): string {
  const trimmed = title.trim().replace(/\s+/g, " ");
  // Untitled evidence still gets a recognisable tab title.
  if (!trimmed) return `${evidenceTitlePrefix} | Evidence`;
  // Short titles fit the tab as they are.
  if (trimmed.length <= evidenceTitleMaxLength) return `${evidenceTitlePrefix} | ${trimmed}`;
  return `${evidenceTitlePrefix} | ${trimmed.slice(0, evidenceTitleMaxLength - 1).trimEnd()}…`;
}

/** The viewer shows the evidence's current title, which may differ from the recorded session name. */
export function nameArchiveAfterEvidence(archive: SessionArchive, evidenceTitle: string): SessionArchive {
  // Not renamed since recording.
  if (archive.name === evidenceTitle) return archive;
  return { ...archive, name: evidenceTitle };
}

/** Points the player at a fresh signed URL after the old one expired, keeping time and play state. */
export function resumeVideoFromUrl(videoEl: HTMLVideoElement, url: string): void {
  // Already playing from the newest link; the error has another cause.
  if (videoEl.src === url) return;
  const currentTime = videoEl.currentTime;
  const wasPaused = videoEl.paused;
  videoEl.src = url;
  videoEl.load();
  videoEl.currentTime = currentTime;
  if (!wasPaused) void videoEl.play().catch(() => undefined);
}
