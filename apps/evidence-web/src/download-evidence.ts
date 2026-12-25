import { zipSync, type Zippable } from "fflate";

import { findRecordingArtifact, isVoiceArtifact, recordingFileNameForMimeType, sessionArchiveFileName, sessionArchiveV5Schema, voiceFileName, type SessionArchive } from "@jittle-lamp/shared";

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

/** Saves a recording's files. `hasAllFiles` is false when its voice could not be read and is not in the ZIP. */
export async function downloadEvidenceAsZip(input: {
  getToken: FetchToken;
  evidenceId: string;
  orgId?: string | undefined;
  title: string;
}): Promise<{ hasAllFiles: boolean }> {
  const { getToken, evidenceId, orgId, title } = input;

  const artifactResult = await api.listEvidenceArtifacts(getToken, evidenceId, orgId);
  const recording = artifactResult.artifacts.find((artifact) => artifact.kind === "recording");
  const archive = artifactResult.artifacts.find((artifact) => artifact.kind === "network-log");
  if (!recording || !archive) {
    throw new Error("Evidence is missing the recording or archive artifact.");
  }

  const voice = artifactResult.artifacts.find((artifact) => isVoiceArtifact(artifact) && artifact.uploadStatus === "uploaded");
  const readArtifact = async (artifactId: string): Promise<Uint8Array> =>
    fetchBytes((await api.createArtifactReadUrl(getToken, evidenceId, artifactId, orgId)).url);
  const [recordingBytes, archiveBytes, voiceBytes] = await Promise.all([
    readArtifact(recording.id),
    readArtifact(archive.id),
    voice ? readArtifact(voice.id).catch(() => null) : null
  ]);

  let metadata = archiveBytes;
  const filenameInZip = recordingFileNameForMimeType(recording.mimeType);
  if (filenameInZip === "recording.mp4") metadata = alignMp4Metadata(archiveBytes, recordingBytes.byteLength);
  const files: Zippable = {
    [sessionArchiveFileName]: metadata,
    [filenameInZip]: [recordingBytes, { level: 0 }]
  };
  if (voiceBytes) files[voiceFileName] = [voiceBytes, { level: 0 }];
  const zip = zipSync(files);

  const blob = new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" });
  const filename = `${slugify(title) || evidenceId}.zip`;
  triggerDownload(blob, filename);
  return { hasAllFiles: !voice || voiceBytes !== null };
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
