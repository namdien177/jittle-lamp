import { unzipSync } from "fflate";
import {
  findRecordingArtifact,
  isRecordingArtifactKind,
  recordingFileNameForMimeType,
  sessionArchiveFileName,
  parseSessionArchiveJson,
  pickSessionBundleFiles,
  voiceFileName,
  type ActionMergeGroup,
  type SessionArchive,
  type SessionLoader,
  type TimelineItem
} from "@jittle-lamp/shared";
import { deriveTimeline, getArchiveMergeGroups } from "@jittle-lamp/viewer-core";
import type { LoadVoice } from "@jittle-lamp/viewer-react";

export type LoadedSession = {
  archive: SessionArchive;
  videoUrl: string;
  /** Null while the video streams from its link instead. */
  recordingBytes: Uint8Array | null;
  timeline: TimelineItem[];
  mergeGroups: ActionMergeGroup[];
  /** Reads what was said while recording; null for a recording without a voice. */
  loadVoice: LoadVoice | null;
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
  return name === sessionArchiveFileName || name === voiceFileName || isRecordingArtifactKind(name);
}

/** The sound that belongs to the archive. Without `voice` there, nobody knows where on the video it starts. */
export function pickVoice(archive: Pick<SessionArchive, "voice">, file: Uint8Array | null): Uint8Array | null {
  if (!archive.voice || !file?.byteLength) return null;
  return file;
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
    const { archiveJson, recording, recordingFileName, recordingMimeType, voice: voiceFile } = await readSessionBundle(file);

    const archive = parseSessionArchiveJson(archiveJson);
    const voice = pickVoice(archive, voiceFile);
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
      mergeGroups: getArchiveMergeGroups(archive),
      loadVoice: voice ? async () => voice : null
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
  voice?: RemoteVoice | null;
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
    mergeGroups: getArchiveMergeGroups(archive),
    loadVoice: input.voice ? remoteVoiceLoader(input.voice) : null
  };
}

export type RemoteVoice = {
  /** A signed link that expires, or null when there was none. */
  url: string | null;
  /** Signs a new one. */
  renewUrl: () => Promise<string | null>;
};

async function fetchVoiceBytes(url: string): Promise<Uint8Array> {
  // The picture is worth more than the sound while both are on their way.
  const response = await fetch(url, { priority: "low" });
  if (!response.ok) throw new Error(`Unable to load the voice (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

// Someone can turn the voice on long after the page opened, when the first link no longer works.
async function fetchVoice(voice: RemoteVoice): Promise<Uint8Array> {
  if (voice.url !== null) {
    const bytes = await fetchVoiceBytes(voice.url).catch(() => null);
    if (bytes) return bytes;
  }
  const url = await voice.renewUrl();
  if (url === null) throw new Error("The voice has no link.");
  return fetchVoiceBytes(url);
}

/** Fetches the voice when it is first asked for and keeps it; a failed try can be repeated. */
export function remoteVoiceLoader(voice: RemoteVoice): LoadVoice {
  let loading: Promise<Uint8Array> | null = null;
  return () => {
    loading ??= fetchVoice(voice).catch((error: unknown) => {
      loading = null;
      throw error;
    });
    return loading;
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
