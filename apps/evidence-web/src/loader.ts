import { unzipSync } from "fflate";
import {
  findRecordingArtifact,
  isRecordingArtifactKind,
  recordingFileNameForMimeType,
  sessionArchiveFileName,
  parseSessionArchiveJson,
  pickSessionBundleFiles,
  type ActionMergeGroup,
  type SessionArchive,
  type SessionLoader,
  type TimelineItem
} from "@jittle-lamp/shared";
import { deriveTimeline, getArchiveMergeGroups } from "@jittle-lamp/viewer-core";

export type LoadedSession = {
  archive: SessionArchive;
  videoUrl: string;
  /** Null while the video streams from its link instead. */
  recordingBytes: Uint8Array | null;
  timeline: TimelineItem[];
  mergeGroups: ActionMergeGroup[];
};

export type ZipSession = LoadedSession & { recordingBytes: Uint8Array };

function createVideoBlob(bytes: Uint8Array, mimeType: string): Blob {
  // File reads, fetch and fflate all return ordinary ArrayBuffer-backed views.
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType });
}

export async function readSessionBundle(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Runner ZIPs also contain a report and per-step screenshots. Neither is used by the player.
  return pickSessionBundleFiles(unzipSync(bytes, { filter: isSessionFile }));
}

function isSessionFile(entry: { name: string }): boolean {
  const name = entry.name.slice(entry.name.lastIndexOf("/") + 1);
  return name === sessionArchiveFileName || isRecordingArtifactKind(name);
}

// Manual uploads can have an MP4 download and a pre-conversion WebM declaration.
export function alignRecordingArtifact(archive: Pick<SessionArchive, "sessionId" | "artifacts">, mimeType: string, bytes: number): void {
  const kind = recordingFileNameForMimeType(mimeType);
  const recording = findRecordingArtifact(archive);
  // Preserve the original codec information when the recording has not changed format.
  if (recording?.kind === kind) return;
  const artifact = { kind, mimeType, bytes, relativePath: `${archive.sessionId}/${kind}` };
  if (!recording) {
    archive.artifacts.push(artifact);
    return;
  }
  Object.assign(recording, artifact);
}

export class WebSessionZipLoader implements SessionLoader<File, ZipSession> {
  async load(file: File): Promise<ZipSession> {
    const { archiveJson, recording, recordingFileName, recordingMimeType } = await readSessionBundle(file);

    const archive = parseSessionArchiveJson(archiveJson);
    alignRecordingArtifact(archive, recordingMimeType, recording.byteLength);

    // The archive's MIME type may carry codecs; it is used only when it describes the bundled file.
    const declared = archive.artifacts.find((artifact) => artifact.kind === recordingFileName);
    const blob = createVideoBlob(recording, declared?.mimeType || recordingMimeType);
    const videoUrl = URL.createObjectURL(blob);

    return {
      archive,
      videoUrl,
      recordingBytes: recording,
      timeline: deriveTimeline(archive),
      mergeGroups: getArchiveMergeGroups(archive)
    };
  }
}

export async function loadSessionZip(file: File): Promise<ZipSession> {
  return new WebSessionZipLoader().load(file);
}

export async function loadRemoteSessionArtifacts(input: {
  archiveUrl: string;
  videoUrl: string;
  videoMimeType?: string;
  bufferVideo?: boolean;
  signal?: AbortSignal;
}): Promise<LoadedSession> {
  const fetchInit = input.signal ? { signal: input.signal } : undefined;
  // The video does not depend on the archive, so both downloads start together.
  const recordingBytesPromise = input.bufferVideo ? fetchRecordingBytes(input.videoUrl, fetchInit) : null;
  if (!input.bufferVideo) preconnectTo(input.videoUrl);
  // Keep a failed video download from surfacing as an unhandled rejection while the archive loads.
  recordingBytesPromise?.catch(() => undefined);

  const response = await fetch(input.archiveUrl, fetchInit);
  if (!response.ok) {
    throw new Error(`Unable to load session archive (${response.status}).`);
  }

  const archive = parseSessionArchiveJson(await response.text());
  const recordingArtifact = findRecordingArtifact(archive);
  let videoUrl = input.videoUrl;
  let recordingBytes: Uint8Array | null = null;

  if (recordingBytesPromise) {
    recordingBytes = await recordingBytesPromise;
    const blob = createVideoBlob(recordingBytes, input.videoMimeType || recordingArtifact?.mimeType || "video/webm");
    videoUrl = URL.createObjectURL(blob);
  }

  return {
    archive,
    videoUrl,
    recordingBytes,
    timeline: deriveTimeline(archive),
    mergeGroups: getArchiveMergeGroups(archive)
  };
}

async function fetchRecordingBytes(url: string, init: RequestInit | undefined): Promise<Uint8Array> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`Unable to load recording (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

// Opens the connection to the video host while the archive downloads, so the player's first
// request skips DNS and TLS setup.
function preconnectTo(url: string): void {
  if (typeof document === "undefined") return;
  let origin: string;
  try {
    origin = new URL(url, window.location.href).origin;
  } catch {
    return;
  }
  if (origin === window.location.origin) return;
  if (document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) return;
  const link = document.createElement("link");
  link.rel = "preconnect";
  link.href = origin;
  document.head.append(link);
}
