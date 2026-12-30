import { Buffer } from "node:buffer";
import {
	findVoiceProblem,
	isRecordingArtifactKind,
	maxVoiceUploadBytes,
	recordingArtifactMimeTypes,
	recordingFileNames,
	safeParseSessionArchiveJson,
	sessionArchiveFileName,
	voiceArtifactMimeType,
	voiceFileName,
} from "@jittle-lamp/shared";
import { and, desc, eq } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
	automationApiTokens,
	desktopRecordingSessions,
	evidenceArtifacts,
	evidences,
} from "../db/schema";
import { createUuidV7 } from "../db/uuid";
import {
	apiErrorSchema,
	createApiError,
	createDbUnavailableError,
} from "../http/api-error";
import {
	catchDailyQuotaExceeded,
	createDailyQuotaExceededError,
} from "../http/daily-upload-quota";
import type { ClerkAuthPlugin } from "../plugins/clerk-auth";
import { verifyAiUserAccess } from "../services/ai-user-access";
import {
	AUTOMATION_API_TOKEN_SCOPE,
	createAutomationApiToken,
	revokeAutomationApiToken,
	verifyAutomationApiToken,
} from "../services/automation-api-tokens";
import {
	assertDailyUploadQuota,
	DailyUploadQuotaExceededError,
} from "../services/daily-upload-quota";
import {
	evidenceActivityEntity,
	getRequestIpAddress,
	recordOrganizationActivity,
} from "../services/organization-activity";
import { organizationMemberHasPermission } from "../services/organization-permissions";
import { findRecordingGaps } from "../services/recording-context";
import {
	MAX_EVIDENCE_ZIP_UNCOMPRESSED_BYTES,
	unzipBounded,
	ZipTooLargeError,
} from "../services/zip-limits";

const DEFAULT_AUTOMATION_TOKEN_EXPIRES_IN_DAYS = 365;
const MAX_AUTOMATION_TOKEN_EXPIRES_IN_DAYS = 3650;
const MAX_AUTOMATION_ZIP_BYTES = 20 * 1024 * 1024;

const deriveArchiveDurationMs = (archive: {
	createdAt: string;
	updatedAt: string;
	summary?: { videoDurationMs?: number | null };
}): number | null => {
	if (
		typeof archive.summary?.videoDurationMs === "number" &&
		Number.isFinite(archive.summary.videoDurationMs)
	) {
		return archive.summary.videoDurationMs;
	}
	const start = Date.parse(archive.createdAt);
	const end = Date.parse(archive.updatedAt);
	return Number.isFinite(start) && Number.isFinite(end)
		? Math.max(0, end - start)
		: null;
};

const createAutomationTokenBodySchema = t.Object({
	label: t.Optional(t.String({ minLength: 1, maxLength: 80 })),
	orgId: t.Optional(t.String({ minLength: 1 })),
	permanent: t.Optional(t.Boolean()),
	expiresInDays: t.Optional(
		t.Number({ minimum: 1, maximum: MAX_AUTOMATION_TOKEN_EXPIRES_IN_DAYS }),
	),
});

const automationTokenParamsSchema = t.Object({
	id: t.String({ minLength: 1 }),
});

const automationUploadQuerySchema = t.Object({
	orgId: t.Optional(t.String({ minLength: 1 })),
	title: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
	sourceExternalId: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
});

const automationTokenSummarySchema = t.Object({
	id: t.String({ minLength: 1 }),
	orgId: t.String({ minLength: 1 }),
	label: t.String({ minLength: 1 }),
	token: t.Union([t.String({ minLength: 1 }), t.Null()]),
	tokenPrefix: t.String({ minLength: 1 }),
	scopes: t.Array(t.String({ minLength: 1 })),
	createdAt: t.Number(),
	expiresAt: t.Union([t.Number(), t.Null()]),
	lastUsedAt: t.Union([t.Number(), t.Null()]),
	revokedAt: t.Union([t.Number(), t.Null()]),
});

const createAutomationTokenResponseSchema = t.Object({
	apiToken: automationTokenSummarySchema,
	token: t.String({ minLength: 1 }),
});

const listAutomationTokensResponseSchema = t.Object({
	apiTokens: t.Array(automationTokenSummarySchema),
});

const revokeAutomationTokenResponseSchema = t.Object({
	apiToken: t.Object({
		id: t.String({ minLength: 1 }),
		revokedAt: t.Number(),
	}),
});

const automationUploadResponseSchema = t.Object({
	evidence: t.Object({
		id: t.String({ minLength: 1 }),
		orgId: t.String({ minLength: 1 }),
		title: t.String({ minLength: 1 }),
		sourceExternalId: t.String({ minLength: 1 }),
	}),
	artifacts: t.Array(
		t.Object({
			id: t.String({ minLength: 1 }),
			kind: t.String({ minLength: 1 }),
			mimeType: t.String({ minLength: 1 }),
			bytes: t.Number(),
			checksum: t.String({ minLength: 1 }),
		}),
	),
	limits: t.Object({
		maxZipBytes: t.Number(),
	}),
	// What the recording leaves out, told to the recorder while it can still record again.
	gaps: t.Array(t.Object({ code: t.String(), message: t.String() })),
});

const parseScopes = (value: string): string[] =>
	value
		.split(" ")
		.map((scope) => scope.trim())
		.filter(Boolean);

const mapAutomationTokenSummary = (token: {
	id: string;
	orgId: string;
	label: string;
	tokenSecret: string;
	tokenPrefix: string;
	scopes: string;
	createdAt: number;
	expiresAt: number | null;
	lastUsedAt: number | null;
	revokedAt: number | null;
}) => ({
	id: token.id,
	orgId: token.orgId,
	label: token.label,
	token: token.tokenSecret,
	tokenPrefix: token.tokenPrefix,
	scopes: parseScopes(token.scopes),
	createdAt: token.createdAt,
	expiresAt: token.expiresAt,
	lastUsedAt: token.lastUsedAt,
	revokedAt: token.revokedAt,
});

const readBearerToken = (request: Request): string | null => {
	const authHeader = request.headers.get("authorization");
	return authHeader?.startsWith("Bearer ")
		? authHeader.slice("Bearer ".length).trim()
		: null;
};

const encodeSha256Hex = async (payload: Uint8Array): Promise<string> => {
	const copy = new Uint8Array(payload.byteLength);
	copy.set(payload);
	const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
	return Array.from(new Uint8Array(digest))
		.map((value) => value.toString(16).padStart(2, "0"))
		.join("");
};

const sha256HexToBase64 = (hex: string): string => {
	const bytes = new Uint8Array(
		hex.match(/.{1,2}/g)?.map((part) => Number.parseInt(part, 16)) ?? [],
	);
	return Buffer.from(bytes).toString("base64");
};

type ZipFile = {
	kind: "recording" | "network-log" | "attachment";
	name: string;
	mimeType: string;
	body: Uint8Array;
};

const describeStoredFile = async (file: ZipFile) => ({
	...file,
	id: createUuidV7(),
	bytes: file.body.byteLength,
	sha256: await encodeSha256Hex(file.body),
});

const validateAutomationZip = (zipBytes: Uint8Array) => {
	let files: Record<string, Uint8Array>;
	let fileNames: string[];
	try {
		const unzipped = unzipBounded(zipBytes, {
			maxUncompressedBytes: MAX_EVIDENCE_ZIP_UNCOMPRESSED_BYTES,
			include: (name) =>
				isRecordingArtifactKind(name) ||
				name === sessionArchiveFileName ||
				name === voiceFileName,
		});
		files = unzipped.files;
		fileNames = [...unzipped.names].sort();
	} catch (error) {
		if (error instanceof ZipTooLargeError) {
			return {
				ok: false as const,
				status: 413 as const,
				code: "AUTOMATION_UPLOAD_TOO_LARGE",
				message: `Automation evidence ${error.message}`,
			};
		}
		return {
			ok: false as const,
			message: "Upload body must be a readable ZIP archive",
		};
	}

	// The extension and runner bundle recording.webm; the macOS app bundles recording.mp4.
	const recordingFileName = fileNames.find(isRecordingArtifactKind);
	const expectedFileCount = fileNames.includes(voiceFileName) ? 3 : 2;
	if (
		fileNames.length !== expectedFileCount ||
		!fileNames.includes(sessionArchiveFileName) ||
		!recordingFileName
	) {
		return {
			ok: false as const,
			message: `ZIP must contain exactly ${sessionArchiveFileName} and one of ${recordingFileNames.join(" or ")} at the root, and optionally ${voiceFileName}`,
		};
	}

	const archiveJson = files[sessionArchiveFileName];
	const recording = files[recordingFileName];
	if (!archiveJson || !recording) {
		return {
			ok: false as const,
			message: "ZIP is missing required session files",
		};
	}
	if (recording.byteLength === 0) {
		return {
			ok: false as const,
			message: `${recordingFileName} must not be empty`,
		};
	}

	const voice = files[voiceFileName] ?? null;
	if (voice?.byteLength === 0) {
		return {
			ok: false as const,
			message: `${voiceFileName} must not be empty`,
		};
	}
	if (voice && voice.byteLength > maxVoiceUploadBytes) {
		return {
			ok: false as const,
			status: 413 as const,
			code: "AUTOMATION_UPLOAD_TOO_LARGE",
			message: `${voiceFileName} must be ${maxVoiceUploadBytes / (1024 * 1024)} MB or smaller`,
		};
	}

	const parsedArchive = safeParseSessionArchiveJson(archiveJson);
	if (!parsedArchive.success) {
		return {
			ok: false as const,
			message: `Invalid ${sessionArchiveFileName}: ${parsedArchive.error.message}`,
		};
	}

	const artifactKinds = new Set(
		parsedArchive.data.artifacts.map((artifact) => artifact.kind),
	);
	if (
		!artifactKinds.has(recordingFileName) ||
		!artifactKinds.has(sessionArchiveFileName)
	) {
		return {
			ok: false as const,
			message: `${sessionArchiveFileName} must declare recording and archive artifacts`,
		};
	}

	// Most archives have no voice; looking for the word first saves reading them twice.
	const archiveText = Buffer.from(archiveJson);
	const voiceProblem =
		!parsedArchive.data.voice && archiveText.includes('"voice"')
			? findVoiceProblem(archiveText.toString("utf8"))
			: null;
	if (voiceProblem) {
		return {
			ok: false as const,
			message: `Invalid voice in ${sessionArchiveFileName}: ${voiceProblem}`,
		};
	}

	// Players need the archive to know where on the video the voice starts.
	if (voice && !parsedArchive.data.voice) {
		return {
			ok: false as const,
			message: `${voiceFileName} needs a voice field in ${sessionArchiveFileName}`,
		};
	}

	const zipFiles: ZipFile[] = [
		{
			kind: "recording",
			name: "recording",
			mimeType: recordingArtifactMimeTypes[recordingFileName],
			body: recording,
		},
		{
			kind: "network-log",
			name: "archive",
			mimeType: "application/json",
			body: archiveJson,
		},
	];
	if (voice) {
		zipFiles.push({
			kind: "attachment",
			name: "voice",
			mimeType: voiceArtifactMimeType,
			body: voice,
		});
	}
	return { ok: true as const, archive: parsedArchive.data, files: zipFiles };
};

export const createAutomationRoutes = (auth: ClerkAuthPlugin) =>
	new Elysia({ name: "automation-routes" })
		.use(auth)
		.guard({ auth: true }, (app) =>
			app
				.post(
					"/automation/api-tokens",
					{
						body: createAutomationTokenBodySchema,
						detail: {
							tags: ["automation"],
							summary: "Issues an API token for automation evidence uploads",
						},
						response: {
							200: createAutomationTokenResponseSchema,
							401: apiErrorSchema,
							403: apiErrorSchema,
							500: apiErrorSchema,
							503: apiErrorSchema,
						},
					},
					async ({ authContext, body, db, requestId, set }) => {
						if (!db) {
							set.status = 503;
							return createDbUnavailableError(requestId);
						}
						if (!authContext.localUserId || !authContext.activeOrgId) {
							set.status = 403;
							return createApiError(
								requestId,
								"AUTOMATION_TOKEN_ACCOUNT_REQUIRED",
								"Only workspace accounts can issue automation API tokens",
								403,
							);
						}

						const orgId = body.orgId ?? authContext.activeOrgId;
						if (
							!(await organizationMemberHasPermission(db, {
								organizationId: orgId,
								localUserId: authContext.localUserId,
								permission: "evidence.create",
							}))
						) {
							set.status = 403;
							return createApiError(
								requestId,
								"AUTOMATION_TOKEN_FORBIDDEN",
								"Your role cannot create evidence in this organization",
								403,
							);
						}

						const label = body.label?.trim() || "Automation evidence uploader";
						const days = Math.trunc(
							body.expiresInDays ?? DEFAULT_AUTOMATION_TOKEN_EXPIRES_IN_DAYS,
						);
						const expiresAt = body.permanent
							? null
							: Date.now() + days * 24 * 60 * 60 * 1000;
						return createAutomationApiToken(db, {
							userId: authContext.localUserId,
							orgId,
							label,
							expiresAt,
						});
					},
				)
				.get(
					"/automation/api-tokens",
					{
						detail: {
							tags: ["automation"],
							summary: "Lists automation API tokens for the current account",
						},
						response: {
							200: listAutomationTokensResponseSchema,
							401: apiErrorSchema,
							403: apiErrorSchema,
							500: apiErrorSchema,
							503: apiErrorSchema,
						},
					},
					async ({ authContext, db, requestId, set }) => {
						if (!db) {
							set.status = 503;
							return createDbUnavailableError(requestId);
						}
						if (!authContext.localUserId) {
							set.status = 403;
							return createApiError(
								requestId,
								"AUTOMATION_TOKEN_ACCOUNT_REQUIRED",
								"Only workspace accounts can list automation API tokens",
								403,
							);
						}

						const rows = await db.query.automationApiTokens.findMany({
							where: eq(automationApiTokens.userId, authContext.localUserId),
							columns: {
								id: true,
								orgId: true,
								label: true,
								tokenSecret: true,
								tokenPrefix: true,
								scopes: true,
								createdAt: true,
								expiresAt: true,
								lastUsedAt: true,
								revokedAt: true,
							},
							orderBy: desc(automationApiTokens.createdAt),
						});

						return { apiTokens: rows.map(mapAutomationTokenSummary) };
					},
				)
				.delete(
					"/automation/api-tokens/:id",
					{
						params: automationTokenParamsSchema,
						detail: {
							tags: ["automation"],
							summary: "Revokes an automation API token",
						},
						response: {
							200: revokeAutomationTokenResponseSchema,
							401: apiErrorSchema,
							403: apiErrorSchema,
							404: apiErrorSchema,
							500: apiErrorSchema,
							503: apiErrorSchema,
						},
					},
					async ({ authContext, db, params, requestId, set }) => {
						if (!db) {
							set.status = 503;
							return createDbUnavailableError(requestId);
						}
						if (!authContext.localUserId) {
							set.status = 403;
							return createApiError(
								requestId,
								"AUTOMATION_TOKEN_ACCOUNT_REQUIRED",
								"Only workspace accounts can revoke automation API tokens",
								403,
							);
						}

						const revokedAt = Date.now();
						const revoked = await revokeAutomationApiToken(db, {
							tokenId: params.id,
							userId: authContext.localUserId,
						});
						if (!revoked) {
							set.status = 404;
							return createApiError(
								requestId,
								"AUTOMATION_TOKEN_NOT_FOUND",
								"Automation API token not found",
								404,
							);
						}

						return { apiToken: { id: params.id, revokedAt } };
					},
				),
		)
		.post(
			"/automation/evidences/zip",
			{
				query: automationUploadQuerySchema,
				detail: {
					tags: ["automation"],
					summary: "Uploads a complete automation evidence ZIP",
				},
				response: {
					200: automationUploadResponseSchema,
					400: apiErrorSchema,
					401: apiErrorSchema,
					403: apiErrorSchema,
					413: apiErrorSchema,
					415: apiErrorSchema,
					429: apiErrorSchema,
					500: apiErrorSchema,
					503: apiErrorSchema,
				},
			},
			async ({
				storageRegistry,
				db,
				query,
				request,
				requestId,
				set,
				voiceTranscriber,
			}) => {
				if (!db) {
					set.status = 503;
					return createDbUnavailableError(requestId);
				}

				const bearerToken = readBearerToken(request);
				if (!bearerToken) {
					set.status = 401;
					return createApiError(
						requestId,
						"AUTOMATION_AUTH_REQUIRED",
						"Automation API token required",
						401,
					);
				}
				let apiToken: { id: string; orgId: string; userId: string };
				const isAiToken = bearerToken.startsWith("jl_ai_");
				if (isAiToken) {
					const access = await verifyAiUserAccess(db, request);
					if (!access.ok) {
						set.status = access.status;
						return createApiError(
							requestId,
							access.code,
							access.message,
							access.status,
						);
					}
					// MCP uploads name their destination explicitly, independent of the browser's active org.
					if (!query.orgId) {
						set.status = 400;
						return createApiError(
							requestId,
							"AI_UPLOAD_ORG_REQUIRED",
							"orgId is required for AI evidence uploads",
							400,
						);
					}
					apiToken = {
						id: access.token.id,
						userId: access.token.userId,
						orgId: query.orgId,
					};
				} else {
					const automationToken = await verifyAutomationApiToken(
						db,
						bearerToken,
					);
					if (!automationToken?.scopes.includes(AUTOMATION_API_TOKEN_SCOPE)) {
						set.status = 401;
						return createApiError(
							requestId,
							"AUTOMATION_AUTH_INVALID_TOKEN",
							"Invalid or expired automation API token",
							401,
						);
					}
					if (query.orgId && query.orgId !== automationToken.orgId) {
						set.status = 403;
						return createApiError(
							requestId,
							"AUTOMATION_ORG_FORBIDDEN",
							"Automation token belongs to a different organization",
							403,
						);
					}
					apiToken = automationToken;
				}
				const tokenMetadata = isAiToken
					? { aiTokenId: apiToken.id }
					: { automationTokenId: apiToken.id };
				if (
					!(await organizationMemberHasPermission(db, {
						organizationId: apiToken.orgId,
						localUserId: apiToken.userId,
						permission: "evidence.create",
					}))
				) {
					set.status = 403;
					return createApiError(
						requestId,
						"AUTOMATION_EVIDENCE_CREATE_FORBIDDEN",
						"Token owner can no longer create evidence in this organization",
						403,
					);
				}

				const contentType = request.headers.get("content-type") ?? "";
				if (!contentType.toLowerCase().includes("application/zip")) {
					set.status = 415;
					return createApiError(
						requestId,
						"AUTOMATION_UPLOAD_CONTENT_TYPE_INVALID",
						"Upload content-type must be application/zip",
						415,
					);
				}

				const contentLength = Number.parseInt(
					request.headers.get("content-length") ?? "",
					10,
				);
				if (
					Number.isFinite(contentLength) &&
					contentLength > MAX_AUTOMATION_ZIP_BYTES
				) {
					set.status = 413;
					return createApiError(
						requestId,
						"AUTOMATION_UPLOAD_TOO_LARGE",
						"Automation evidence ZIP must be 20 MB or smaller",
						413,
					);
				}

				const zipBytes = new Uint8Array(await request.arrayBuffer());
				if (zipBytes.byteLength > MAX_AUTOMATION_ZIP_BYTES) {
					set.status = 413;
					return createApiError(
						requestId,
						"AUTOMATION_UPLOAD_TOO_LARGE",
						"Automation evidence ZIP must be 20 MB or smaller",
						413,
					);
				}

				const validated = validateAutomationZip(zipBytes);
				if (!validated.ok) {
					const status = "status" in validated ? validated.status : 400;
					set.status = status;
					return createApiError(
						requestId,
						"code" in validated
							? validated.code
							: "AUTOMATION_UPLOAD_ZIP_INVALID",
						validated.message,
						status,
					);
				}

				const files = await Promise.all(
					validated.files.map(describeStoredFile),
				);
				const now = Date.now();
				const title = query.title?.trim() || validated.archive.name;
				const sourceExternalId =
					query.sourceExternalId?.trim() || validated.archive.sessionId;
				const writeTarget = await storageRegistry.forWrite(apiToken.orgId);
				const transaction = db.transaction(async (tx) => {
					const [evidence] = await tx
						.insert(evidences)
						.values({
							orgId: apiToken.orgId,
							createdBy: apiToken.userId,
							title,
							sourceType: "automation-test",
							sourceExternalId,
							sourceMetadata: JSON.stringify({
								...tokenMetadata,
								sessionId: validated.archive.sessionId,
								durationMs: deriveArchiveDurationMs(validated.archive),
								actionCount:
									validated.archive.summary.actionCount ??
									validated.archive.sections.actions.filter(
										(entry) => entry.payload.kind === "interaction",
									).length,
								requestCount:
									validated.archive.summary.requestCount ??
									validated.archive.sections.network.length,
							}),
							scopeType: "organization",
							scopeId: apiToken.orgId,
							updatedAt: now,
						})
						.returning({ id: evidences.id, orgId: evidences.orgId });
					if (!evidence) {
						throw new Error("Failed to create automation evidence");
					}
					await assertDailyUploadQuota(tx, {
						orgId: evidence.orgId,
						storageId: writeTarget.storageId,
						additionalBytes: files.reduce(
							(total, file) => total + file.bytes,
							0,
						),
						now,
					});

					await tx
						.insert(desktopRecordingSessions)
						.values({
							sessionId: validated.archive.sessionId,
							evidenceId: evidence.id,
							orgId: evidence.orgId,
							createdBy: apiToken.userId,
							sourceMetadata: JSON.stringify({
								source: "automation-api",
								...tokenMetadata,
							}),
							updatedAt: now,
						})
						.onConflictDoUpdate({
							target: [
								desktopRecordingSessions.orgId,
								desktopRecordingSessions.sessionId,
							],
							set: {
								evidenceId: evidence.id,
								sourceMetadata: JSON.stringify({
									source: "automation-api",
									...tokenMetadata,
								}),
								updatedAt: now,
							},
						});

					const stored = files.map((file) => ({
						...file,
						s3Key: `uploads/${apiToken.orgId}/${evidence.id}/automation-${file.name}-${crypto.randomUUID()}`,
					}));
					await tx.insert(evidenceArtifacts).values(
						stored.map((file) => ({
							id: file.id,
							evidenceId: evidence.id,
							kind: file.kind,
							s3Key: file.s3Key,
							storageId: writeTarget.storageId,
							mimeType: file.mimeType,
							bytes: file.bytes,
							checksum: `sha256:${file.sha256}`,
							uploadStatus: "uploading" as const,
							updatedAt: now,
						})),
					);
					return { evidence, files: stored };
				});
				const created = await transaction.catch(catchDailyQuotaExceeded);
				if (created instanceof DailyUploadQuotaExceededError) {
					set.status = 429;
					return createDailyQuotaExceededError(requestId, created);
				}

				await Promise.all(
					created.files.map((file) =>
						writeTarget.storage.putObject({
							key: file.s3Key,
							body: file.body,
							contentType: file.mimeType,
							checksumSha256: sha256HexToBase64(file.sha256),
						}),
					),
				);

				await db
					.update(evidenceArtifacts)
					.set({ uploadStatus: "uploaded", updatedAt: Date.now() })
					.where(
						and(
							eq(evidenceArtifacts.evidenceId, created.evidence.id),
							eq(evidenceArtifacts.uploadStatus, "uploading"),
						),
					);

				await recordOrganizationActivity(db, {
					organizationId: created.evidence.orgId,
					actorUserId: apiToken.userId,
					action: "evidence.created",
					entity: evidenceActivityEntity(created.evidence.id),
					message: "Created automation evidence recording",
					metadata: {
						sourceType: "automation-test",
						sessionId: validated.archive.sessionId,
						...tokenMetadata,
						maxZipBytes: MAX_AUTOMATION_ZIP_BYTES,
					},
					ipAddress: getRequestIpAddress(request),
				});

				if (validated.archive.voice) {
					voiceTranscriber?.scheduleAuto({
						orgId: created.evidence.orgId,
						evidenceId: created.evidence.id,
					});
				}

				return {
					evidence: {
						id: created.evidence.id,
						orgId: created.evidence.orgId,
						title,
						sourceExternalId,
					},
					artifacts: created.files.map((file) => ({
						id: file.id,
						kind: file.kind,
						mimeType: file.mimeType,
						bytes: file.bytes,
						checksum: `sha256:${file.sha256}`,
					})),
					limits: {
						maxZipBytes: MAX_AUTOMATION_ZIP_BYTES,
					},
					gaps: findRecordingGaps(validated.archive),
				};
			},
		);
