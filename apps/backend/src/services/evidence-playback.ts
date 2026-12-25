import { isVoiceArtifact } from "@jittle-lamp/shared";
import { and, desc, eq, isNull } from "drizzle-orm";

import { evidenceArtifacts, evidences } from "../db/schema";
import type { ArchiveCompactor } from "./archive-compaction";
import { type ArtifactStorage, canSignReadUrls } from "./artifact-storage";
import type { StorageRegistry } from "./storage-registry";
import type { BackendDb } from "./user-provisioning";

/**
 * Evidence is "ready" once it has at least one artifact and every artifact has
 * finished uploading; otherwise it is still a draft/in-flight upload. Lets
 * clients distinguish viewable evidence from incomplete upload drafts.
 */
export const deriveEvidenceStatus = (
	artifacts: { uploadStatus: string }[],
): "ready" | "pending" => {
	// Nothing has been uploaded yet.
	if (artifacts.length === 0) return "pending";
	// At least one file is still on its way.
	if (artifacts.some((artifact) => artifact.uploadStatus !== "uploaded")) {
		return "pending";
	}
	return "ready";
};

const readFiniteNumber = (value: unknown): number | null => {
	if (typeof value !== "number") return null;
	if (!Number.isFinite(value)) return null;
	return value;
};

export const parseEvidenceStats = (
	sourceMetadata: string | null,
): {
	durationMs: number | null;
	actionCount: number | null;
	requestCount: number | null;
} => {
	// No metadata was recorded for this evidence.
	if (!sourceMetadata) {
		return { durationMs: null, actionCount: null, requestCount: null };
	}
	try {
		const metadata = JSON.parse(sourceMetadata) as {
			durationMs?: unknown;
			actionCount?: unknown;
			requestCount?: unknown;
		};
		return {
			durationMs: readFiniteNumber(metadata.durationMs),
			actionCount: readFiniteNumber(metadata.actionCount),
			requestCount: readFiniteNumber(metadata.requestCount),
		};
	} catch {
		return { durationMs: null, actionCount: null, requestCount: null };
	}
};

/** Loads one live evidence of an organisation with what the viewer needs to play it. */
export const findPlayableEvidence = (
	db: BackendDb,
	args: { evidenceId: string; organizationId: string },
) =>
	db.query.evidences.findFirst({
		where: and(
			eq(evidences.id, args.evidenceId),
			eq(evidences.orgId, args.organizationId),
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

export type PlayableEvidence = NonNullable<
	Awaited<ReturnType<typeof findPlayableEvidence>>
>;

type PlayableArtifact = PlayableEvidence["artifacts"][number];

const playableVideoMimeTypes = [
	"video/mp4",
	"application/x-mpegURL",
	"application/vnd.apple.mpegurl",
];

const isPlayableVideo = (artifact: PlayableArtifact) =>
	playableVideoMimeTypes.includes(artifact.mimeType);

const isWebmVideo = (artifact: PlayableArtifact) =>
	artifact.mimeType === "video/webm";

const selectVideoArtifact = (
	recordings: PlayableArtifact[],
): PlayableArtifact | undefined =>
	recordings.find(isPlayableVideo) ??
	recordings.find(isWebmVideo) ??
	recordings[0];

const removeStorageColumns = ({
	s3Key: _storageKey,
	storageId: _storageId,
	compactionVersion: _compactionVersion,
	...artifact
}: PlayableArtifact) => artifact;

export type EvidencePlaybackResult =
	| {
			ok: true;
			body: {
				evidence: ReturnType<typeof summarizePlayableEvidence>;
				artifacts: ReturnType<typeof removeStorageColumns>[];
				readUrls: {
					artifactId: string;
					url: string;
					expiresAt: number;
					renewAfterMs: number;
				}[];
			};
			artifactIds: string[];
	  }
	| { ok: false; status: 409 | 503; code: string; message: string };

const summarizePlayableEvidence = (
	evidence: PlayableEvidence,
	tags: { id: string; name: string; color: string }[],
) => {
	const { artifacts, tags: _tagAssignments, ...summary } = evidence;
	return {
		...summary,
		thumbnailBase64: null,
		...parseEvidenceStats(summary.sourceMetadata),
		status: deriveEvidenceStatus(artifacts),
		tags,
		createdByProfile: null,
	};
};

const createReadLink = async (
	artifact: PlayableArtifact,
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

/** The link to what was said, or null when there is nothing to hear. */
const createVoiceLink = async (
	voice: PlayableArtifact | undefined,
	storageRegistry: StorageRegistry,
) => {
	// Recorded without a voice, or it is still uploading.
	if (!voice) return null;
	// The recording can be watched without its voice, so losing the voice must not take it away.
	const storage = await storageRegistry.forArtifact(voice).catch(() => null);
	if (!storage || !canSignReadUrls(storage)) return null;
	return createReadLink(voice, storage).catch(() => null);
};

/**
 * Signs short-lived read links for the evidence's best playable recording, its archive and, when
 * someone spoke, their voice.
 * `tags` is what the caller may show: organisation members see the evidence's tags,
 * public share-link viewers see none.
 */
export const createEvidencePlayback = async (args: {
	evidence: PlayableEvidence;
	tags: { id: string; name: string; color: string }[];
	storageRegistry: StorageRegistry;
	archiveCompactor: ArchiveCompactor | null;
}): Promise<EvidencePlaybackResult> => {
	const ready = args.evidence.artifacts.filter(
		(artifact) => artifact.uploadStatus === "uploaded",
	);
	const video = selectVideoArtifact(
		ready.filter((artifact) => artifact.kind === "recording"),
	);
	const archive = ready.find((artifact) => artifact.kind === "network-log");
	// Both files must be uploaded before the viewer can open the evidence.
	if (!video || !archive) {
		return {
			ok: false,
			status: 409,
			code: "EVIDENCE_NOT_READY",
			message: "The recording is still uploading. Try again shortly.",
		};
	}
	const storages = await Promise.all(
		[video, archive].map((artifact) =>
			args.storageRegistry.forArtifact(artifact),
		),
	);
	// Without signed links the browser cannot read the files.
	if (!storages.every(canSignReadUrls)) {
		return {
			ok: false,
			status: 503,
			code: "ARTIFACT_STORAGE_NOT_CONFIGURED",
			message: "S3 artifact storage is not configured",
		};
	}
	const readUrls = await Promise.all(
		[video, archive].map((artifact, index) =>
			createReadLink(
				artifact,
				storages[index] ?? args.storageRegistry.defaultStorage,
			),
		),
	);
	const voiceLink = await createVoiceLink(
		ready.find(isVoiceArtifact),
		args.storageRegistry,
	);
	if (voiceLink) readUrls.push(voiceLink);
	// Older archives get smaller in the background; this open still reads the
	// current object.
	args.archiveCompactor?.schedule(archive);
	return {
		ok: true,
		body: {
			evidence: summarizePlayableEvidence(args.evidence, args.tags),
			artifacts: args.evidence.artifacts.map(removeStorageColumns),
			readUrls,
		},
		artifactIds: readUrls.map((readUrl) => readUrl.artifactId),
	};
};
