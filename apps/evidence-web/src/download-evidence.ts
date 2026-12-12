import { zipSync } from "fflate";

import { findRecordingArtifact, recordingFileNameForMimeType, sessionArchiveFileName, sessionArchiveV5Schema, type SessionArchive } from "@jittle-lamp/shared";

import { api, type FetchToken } from "./api";
import { alignRecordingArtifact } from "./loader";

const recordingMetadata = sessionArchiveV5Schema.pick({ sessionId: true, artifacts: true });

function alignMp4Metadata(bytes: Uint8Array, videoSize: number): Uint8Array {
  // The viewer upgrades old archives on parse. Library downloads must keep the original wire format.
  let raw: Pick<SessionArchive, "sessionId" | "artifacts">;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    // Keep the original file available for recovery even if it cannot be parsed.
    return bytes;
  }
  if (!recordingMetadata.safeParse(raw).success || findRecordingArtifact(raw)?.kind === "recording.mp4") return bytes;
  alignRecordingArtifact(raw, "video/mp4", videoSize);
  return new TextEncoder().encode(JSON.stringify(raw));
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download asset (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export async function downloadEvidenceAsZip(input: {
  getToken: FetchToken;
  evidenceId: string;
  orgId?: string | undefined;
  title: string;
}): Promise<void> {
  const { getToken, evidenceId, orgId, title } = input;

  const artifactResult = await api.listEvidenceArtifacts(getToken, evidenceId, orgId);
  const recording = artifactResult.artifacts.find((artifact) => artifact.kind === "recording");
  const archive = artifactResult.artifacts.find((artifact) => artifact.kind === "network-log");
  if (!recording || !archive) {
    throw new Error("Evidence is missing the recording or archive artifact.");
  }

  const [recordingReadUrl, archiveReadUrl] = await Promise.all([
    api.createArtifactReadUrl(getToken, evidenceId, recording.id, orgId),
    api.createArtifactReadUrl(getToken, evidenceId, archive.id, orgId)
  ]);

  const [recordingBytes, archiveBytes] = await Promise.all([
    fetchBytes(recordingReadUrl.url),
    fetchBytes(archiveReadUrl.url)
  ]);

  let metadata = archiveBytes;
  const filenameInZip = recordingFileNameForMimeType(recording.mimeType);
  if (filenameInZip === "recording.mp4") metadata = alignMp4Metadata(archiveBytes, recordingBytes.byteLength);
  const zip = zipSync({
    [sessionArchiveFileName]: metadata,
    [filenameInZip]: [recordingBytes, { level: 0 }]
  });

  const blob = new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" });
  const filename = `${slugify(title) || evidenceId}.zip`;
  triggerDownload(blob, filename);
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
