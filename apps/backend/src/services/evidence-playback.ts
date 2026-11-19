import { and, desc, eq, isNull } from "drizzle-orm";

import { evidenceArtifacts, evidences } from "../db/schema";
import type { ArchiveCompactor } from "./archive-compaction";
import { type ArtifactStorage, canSignReadUrls } from "./artifact-storage";
import { deriveEvidenceStatus, parseEvidenceStats } from "./evidence-summary";
import type { StorageRegistry } from "./storage-registry";
import type { BackendDb } from "./user-provisioning";

// Evidence metadata plus signed read links for the recording and its session archive: what a
// viewer needs to play evidence. Used by GET /evidences/:id/playback and the Slack player.
// Callers check the viewer's access first.

export const loadPlaybackEvidence = (
	db: BackendDb,
	input: { evidenceId: string; orgId: string },
) =>
	db.query.evidences.findFirst({
		where: and(
			eq(evidences.id, input.evidenceId),
			eq(evidences.orgId, input.orgId),
			isNull(evidences.deletedAt),
		),
		// The viewer has no use for the thumbnail, the largest column here.
		columns: {
			id: true,
			orgId: true,
			title: true,
			sourceType: true,
			sourceExternalId: true,
			sourceMetadata: true,
			thumbnailMimeType: true,
			createdBy: true,
			createdAt: true,
			updatedAt: true,
		},
		with: {
			artifacts: { orderBy: desc(evidenceArtifacts.createdAt) },
			tags: {
				with: {
					tag: { columns: { id: true, name: true, color: true } },
				},
			},
		},
	});
export type PlaybackEvidence = NonNullable<
	Awaited<ReturnType<typeof loadPlaybackEvidence>>
>;
type PlaybackArtifact = PlaybackEvidence["artifacts"][number];

const STREAMABLE_VIDEO_TYPES = [
	"video/mp4",
	"application/x-mpegURL",
	"application/vnd.apple.mpegurl",
];

const isUploaded = (artifact: PlaybackArtifact) =>
	artifact.uploadStatus === "uploaded";
const isRecording = (artifact: PlaybackArtifact) =>
	artifact.kind === "recording";
const isStreamableVideo = (artifact: PlaybackArtifact) =>
	STREAMABLE_VIDEO_TYPES.includes(artifact.mimeType);
const isWebmVideo = (artifact: PlaybackArtifact) =>
	artifact.mimeType === "video/webm";
const isSessionArchive = (artifact: PlaybackArtifact) =>
	artifact.kind === "network-log";

// The normalised MP4 plays everywhere; the original WebM is the fallback.
const pickVideo = (recordings: PlaybackArtifact[]) => {
	const streamable = recordings.find(isStreamableVideo);
	if (streamable) return streamable;
	const webm = recordings.find(isWebmVideo);
	if (webm) return webm;
	return recordings[0];
};

// Storage keys and storage ids stay on the server.
const publicArtifact = ({
	s3Key: _storageKey,
	storageId: _storageId,
	compactionVersion: _compactionVersion,
	...artifact
}: PlaybackArtifact) => artifact;

export type EvidencePlayback =
	| { status: "not_ready" }
	| { status: "storage_unavailable" }
	| {
			status: "ready";
			videoArtifactId: string;
			archiveArtifactId: string;
			body: ReturnType<typeof playbackBody>;
	  };

const signReadUrl = async (
	artifact: PlaybackArtifact,
	storage: ArtifactStorage,
) => {
	const signed = await storage.createReadUrl({
		key: artifact.s3Key,
		responseContentType: artifact.mimeType,
	});
	return {
		artifactId: artifact.id,
		url: signed.url,
		expiresAt: signed.expiresAt,
		renewAfterMs: Math.max(30_000, signed.ttlSeconds * 1000 * 0.7),
	};
};
type PlaybackReadUrl = Awaited<ReturnType<typeof signReadUrl>>;

const playbackBody = (
	evidence: PlaybackEvidence,
	readUrls: PlaybackReadUrl[],
) => {
	const { artifacts, tags, ...summary } = evidence;
	return {
		evidence: {
			...summary,
			thumbnailBase64: null,
			...parseEvidenceStats(summary.sourceMetadata),
			status: deriveEvidenceStatus(artifacts),
			tags: tags.map((assignment) => assignment.tag),
			createdByProfile: null,
		},
		artifacts: artifacts.map(publicArtifact),
		readUrls,
	};
};

export const createEvidencePlayback = async (
	deps: {
		storageRegistry: StorageRegistry;
		archiveCompactor: ArchiveCompactor | null;
	},
	evidence: PlaybackEvidence,
): Promise<EvidencePlayback> => {
	const ready = evidence.artifacts.filter(isUploaded);
	const video = pickVideo(ready.filter(isRecording));
	const archive = ready.find(isSessionArchive);
	// The recording or its archive is still uploading.
	if (!video || !archive) return { status: "not_ready" };
	const [videoStorage, archiveStorage] = await Promise.all([
		deps.storageRegistry.forArtifact(video),
		deps.storageRegistry.forArtifact(archive),
	]);
	// The storage holding them cannot sign read links.
	if (!canSignReadUrls(videoStorage) || !canSignReadUrls(archiveStorage)) {
		return { status: "storage_unavailable" };
	}
	const readUrls = await Promise.all([
		signReadUrl(video, videoStorage),
		signReadUrl(archive, archiveStorage),
	]);
	// Older archives get smaller in the background; this open still reads the current object.
	deps.archiveCompactor?.schedule(archive);
	return {
		status: "ready",
		videoArtifactId: video.id,
		archiveArtifactId: archive.id,
		body: playbackBody(evidence, readUrls),
	};
};
