import {
	isVoiceArtifact,
	type SessionArchive,
	safeParseSessionArchiveJson,
} from "@jittle-lamp/shared";
import { and, desc, eq, isNull } from "drizzle-orm";

import { evidenceArtifacts, evidences } from "../db/schema";
import {
	AI_ACCESS_TOKEN_SCOPE,
	recordAiAccessTokenUsage,
	type VerifiedAiAccessToken,
	verifyAiAccessToken,
} from "./ai-access-tokens";
import { createEvidencePolicy } from "./evidence-policy";
import { getRequestIpAddress } from "./organization-activity";
import type { StorageRegistry } from "./storage-registry";
import type { BackendDb } from "./user-provisioning";

// Larger archives stay available as a download; parsing one per request would stall the API.
const MAX_READABLE_ARCHIVE_BYTES = 20 * 1024 * 1024;

const readBearerToken = (request: Request): string | null => {
	const authHeader = request.headers.get("authorization");
	return authHeader?.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length).trim()
		: null;
};

const resolveRequestPath = (request: Request): string => {
	const url = new URL(request.url);
	return `${url.pathname}${url.search}`;
};

const findEvidence = (
	db: BackendDb,
	input: { evidenceId: string; orgId: string | undefined },
) =>
	db.query.evidences.findFirst({
		where: and(
			eq(evidences.id, input.evidenceId),
			input.orgId ? eq(evidences.orgId, input.orgId) : undefined,
			isNull(evidences.deletedAt),
		),
		columns: {
			id: true,
			orgId: true,
			teamId: true,
			title: true,
			sourceType: true,
			sourceUri: true,
			sourceExternalId: true,
			sourceMetadata: true,
			createdBy: true,
			createdAt: true,
			updatedAt: true,
		},
	});

type AiEvidence = NonNullable<Awaited<ReturnType<typeof findEvidence>>>;

export type AiEvidenceAccess =
	| { ok: true; token: VerifiedAiAccessToken; evidence: AiEvidence }
	| { ok: false; status: 401 | 403 | 404; code: string; message: string };

const evidenceNotFound = {
	ok: false,
	status: 404,
	code: "EVIDENCE_NOT_FOUND",
	message: "Evidence not found",
} as const;

/** The one gate for reading evidence with an AI token: the owner must be able to view and download it. */
export const openAiEvidence = async (
	db: BackendDb,
	input: { request: Request; evidenceId: string; orgId: string | undefined },
): Promise<AiEvidenceAccess> => {
	const { request } = input;
	const bearerToken = readBearerToken(request);
	if (!bearerToken) {
		return {
			ok: false,
			status: 401,
			code: "AI_AUTH_UNAUTHENTICATED",
			message: "AI access token required",
		};
	}
	const token = await verifyAiAccessToken(db, bearerToken);
	if (!token?.scopes.includes(AI_ACCESS_TOKEN_SCOPE)) {
		return {
			ok: false,
			status: 401,
			code: "AI_AUTH_INVALID_TOKEN",
			message: "Invalid or expired AI access token",
		};
	}

	const evidence = await findEvidence(db, input);
	if (!evidence) return evidenceNotFound;
	await recordAiAccessTokenUsage(db, {
		tokenId: token.id,
		userId: token.userId,
		evidenceId: evidence.id,
		method: request.method,
		path: resolveRequestPath(request),
		ipAddress: getRequestIpAddress(request),
		userAgent: request.headers.get("user-agent"),
	});

	const evidencePolicy = createEvidencePolicy();
	const context = {
		organizationId: evidence.orgId,
		teamId: evidence.teamId,
		userId: token.userId,
	};
	const [canView, canDownload] = await Promise.all([
		evidencePolicy.canViewEvidence(db, context),
		evidencePolicy.canShareEvidence(db, context),
	]);
	if (!canView) return evidenceNotFound;
	if (!canDownload) {
		return {
			ok: false,
			status: 403,
			code: "EVIDENCE_DOWNLOAD_FORBIDDEN",
			message:
				"AI access requires evidence download permission for this organization",
		};
	}
	return { ok: true, token, evidence };
};

export const listAiEvidenceArtifacts = (db: BackendDb, evidenceId: string) =>
	db.query.evidenceArtifacts.findMany({
		where: eq(evidenceArtifacts.evidenceId, evidenceId),
		columns: {
			id: true,
			kind: true,
			s3Key: true,
			storageId: true,
			mimeType: true,
			bytes: true,
			checksum: true,
			uploadStatus: true,
			createdAt: true,
			updatedAt: true,
		},
		orderBy: desc(evidenceArtifacts.createdAt),
	});

export type AiEvidenceArtifact = Awaited<
	ReturnType<typeof listAiEvidenceArtifacts>
>[number];

export const classifyArtifactRole = (
	artifact: Pick<AiEvidenceArtifact, "kind" | "mimeType" | "s3Key">,
): "recording" | "session_archive" | "voice" | "other" => {
	if (artifact.kind === "recording") {
		return "recording";
	}
	if (isVoiceArtifact(artifact)) return "voice";
	if (
		artifact.s3Key.includes("/archive-") ||
		(artifact.kind === "network-log" &&
			artifact.mimeType === "application/json")
	) {
		return "session_archive";
	}
	return "other";
};

export type SessionArchiveRead =
	| { ok: true; archive: SessionArchive }
	| {
			ok: false;
			reason:
				| "no_session_archive"
				| "artifact_not_uploaded"
				| "archive_too_large"
				| "archive_unreadable";
	  };

export const readSessionArchive = async (
	storageRegistry: StorageRegistry,
	artifacts: readonly AiEvidenceArtifact[],
): Promise<SessionArchiveRead> => {
	const artifact = artifacts.find(
		(candidate) => classifyArtifactRole(candidate) === "session_archive",
	);
	if (!artifact) return { ok: false, reason: "no_session_archive" };
	if (artifact.uploadStatus !== "uploaded") {
		return { ok: false, reason: "artifact_not_uploaded" };
	}
	if (artifact.bytes > MAX_READABLE_ARCHIVE_BYTES) {
		return { ok: false, reason: "archive_too_large" };
	}
	const stored = await storageRegistry
		.forArtifact(artifact)
		.then((storage) => storage.getObject({ key: artifact.s3Key }))
		.catch(() => null);
	if (!stored) return { ok: false, reason: "archive_unreadable" };
	const parsed = safeParseSessionArchiveJson(stored);
	if (!parsed.success) return { ok: false, reason: "archive_unreadable" };
	return { ok: true, archive: parsed.data };
};
