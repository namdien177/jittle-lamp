import { commentMoment } from "@jittle-lamp/shared";
import { asc, desc, eq } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
	aiAccessTokens,
	desktopRecordingSessions,
	evidenceComments,
	evidenceTagAssignments,
	organizationEvidenceTags,
	organizations,
} from "../db/schema";
import {
	apiErrorSchema,
	createApiError,
	createDbUnavailableError,
} from "../http/api-error";
import type { ClerkAuthPlugin } from "../plugins/clerk-auth";
import { buildAgentGuide } from "../services/agent-guide";
import {
	AI_ACCESS_TOKEN_SCOPE,
	AI_MCP_TOKEN_SCOPE,
	createAiAccessToken,
	revokeAiAccessToken,
} from "../services/ai-access-tokens";
import {
	classifyArtifactRole,
	listAiEvidenceArtifacts,
	openAiEvidence,
	readSessionArchive,
} from "../services/ai-evidence";
import { canSignReadUrls } from "../services/artifact-storage";
import {
	listRecordingEvents,
	outlineRecording,
	readRecordingEvent,
} from "../services/recording-context";
import type { StorageRegistry } from "../services/storage-registry";
import type { BackendDb } from "../services/user-provisioning";

const DEFAULT_AI_TOKEN_EXPIRES_IN_DAYS = 90;
const MAX_AI_TOKEN_EXPIRES_IN_DAYS = 365;
const DEFAULT_EVENT_PAGE_SIZE = 50;
const MAX_EVENT_PAGE_SIZE = 200;

const createAiTokenBodySchema = t.Object({
	label: t.Optional(t.String({ minLength: 1, maxLength: 80 })),
	access: t.Optional(t.Union([t.Literal("debug"), t.Literal("mcp")])),
	permanent: t.Optional(t.Boolean()),
	expiresInDays: t.Optional(
		t.Number({ minimum: 1, maximum: MAX_AI_TOKEN_EXPIRES_IN_DAYS }),
	),
});

const aiTokenParamsSchema = t.Object({
	id: t.String({ minLength: 1 }),
});

const evidenceDebugParamsSchema = t.Object({
	id: t.String({ minLength: 1 }),
});

const evidenceDebugQuerySchema = t.Object({
	orgId: t.Optional(t.String({ minLength: 1 })),
	includeReadUrls: t.Optional(t.Boolean()),
});

const aiAccessTokenSummarySchema = t.Object({
	id: t.String({ minLength: 1 }),
	label: t.String({ minLength: 1 }),
	token: t.Union([t.String({ minLength: 1 }), t.Null()]),
	tokenVersion: t.Union([t.Literal("v1"), t.Literal("v2")]),
	tokenPrefix: t.String({ minLength: 1 }),
	scopes: t.Array(t.String({ minLength: 1 })),
	createdAt: t.Number(),
	expiresAt: t.Union([t.Number(), t.Null()]),
	lastUsedAt: t.Union([t.Number(), t.Null()]),
	revokedAt: t.Union([t.Number(), t.Null()]),
});

const createAiAccessTokenResponseSchema = t.Object({
	accessToken: aiAccessTokenSummarySchema,
	token: t.String({ minLength: 1 }),
});

const listAiAccessTokensResponseSchema = t.Object({
	accessTokens: t.Array(aiAccessTokenSummarySchema),
});

const revokeAiAccessTokenResponseSchema = t.Object({
	accessToken: t.Object({
		id: t.String({ minLength: 1 }),
		revokedAt: t.Number(),
	}),
});

const artifactReadUrlDebugSchema = t.Object({
	url: t.String({ minLength: 1 }),
	expiresAt: t.Number(),
	renewAfterMs: t.Number(),
});

const eventSectionSchema = t.Union([
	t.Literal("actions"),
	t.Literal("console"),
	t.Literal("network"),
	t.Literal("voice"),
]);

const evidenceEventsQuerySchema = t.Object({
	orgId: t.Optional(t.String({ minLength: 1 })),
	section: t.Optional(eventSectionSchema),
	stepId: t.Optional(t.String({ minLength: 1 })),
	q: t.Optional(t.String({ maxLength: 500 })),
	problems: t.Optional(t.Boolean()),
	fromMs: t.Optional(t.Number()),
	toMs: t.Optional(t.Number()),
	offset: t.Optional(t.Integer({ minimum: 0 })),
	limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_EVENT_PAGE_SIZE })),
});

// `time` reads like the viewer's clock; `offsetMs` is the same moment for fromMs and toMs.
const momentFields = { time: t.String(), offsetMs: t.Number() };

const eventRowFields = {
	id: t.String(),
	...momentFields,
	section: eventSectionSchema,
	kind: t.String(),
	label: t.String(),
	severity: t.String(),
	stepId: t.Nullable(t.String()),
	status: t.Nullable(t.Number()),
	durationMs: t.Nullable(t.Number()),
};

const evidenceEventsResponseSchema = t.Object({
	evidenceId: t.String(),
	total: t.Number(),
	offset: t.Number(),
	nextOffset: t.Nullable(t.Number()),
	events: t.Array(t.Object(eventRowFields)),
});

const evidenceEventResponseSchema = t.Object({
	evidenceId: t.String(),
	event: t.Object({
		...eventRowFields,
		at: t.String(),
		tab: t.Nullable(t.Any()),
		tags: t.Array(t.String()),
		payload: t.Any(),
	}),
});

const recordingOutlineSchema = t.Object({
	page: t.Object({ url: t.String(), title: t.String() }),
	recorder: t.String(),
	testRun: t.Nullable(
		t.Object({
			environment: t.Nullable(t.String()),
			testCaseKey: t.Nullable(t.String()),
			testCaseId: t.Nullable(t.String()),
			runId: t.Nullable(t.String()),
		}),
	),
	startedAt: t.String(),
	durationMs: t.Nullable(t.Number()),
	counts: t.Object({
		actions: t.Number(),
		requests: t.Number(),
		console: t.Number(),
		problems: t.Number(),
	}),
	steps: t.Array(
		t.Object({
			stepId: t.String(),
			ordinal: t.Number(),
			label: t.String(),
			checkpoint: t.Nullable(t.String()),
			status: t.String(),
			...momentFields,
			detail: t.Nullable(t.String()),
		}),
	),
	problems: t.Array(
		t.Object({
			eventId: t.String(),
			...momentFields,
			severity: t.String(),
			source: t.String(),
			title: t.String(),
			cause: t.Nullable(t.String()),
		}),
	),
	notes: t.Array(t.String()),
	// What was said while recording.
	voice: t.Nullable(
		t.Object({
			language: t.Nullable(t.String()),
			durationMs: t.Number(),
			lines: t.Array(
				t.Object({
					eventId: t.String(),
					...momentFields,
					text: t.String(),
				}),
			),
		}),
	),
	gaps: t.Array(t.Object({ code: t.String(), message: t.String() })),
});

const aiEvidenceDebugResponseSchema = t.Object({
	access: t.Object({
		tokenId: t.String({ minLength: 1 }),
		tokenLabel: t.String({ minLength: 1 }),
		userId: t.String({ minLength: 1 }),
		scopes: t.Array(t.String({ minLength: 1 })),
		canAnnotate: t.Boolean(),
	}),
	organization: t.Object({
		id: t.String({ minLength: 1 }),
		name: t.String({ minLength: 1 }),
	}),
	evidence: t.Object({
		id: t.String({ minLength: 1 }),
		orgId: t.String({ minLength: 1 }),
		title: t.String({ minLength: 1 }),
		url: t.Nullable(t.String({ minLength: 1 })),
		sourceType: t.String({ minLength: 1 }),
		sourceUri: t.Union([t.String({ minLength: 1 }), t.Null()]),
		sourceExternalId: t.Union([t.String({ minLength: 1 }), t.Null()]),
		sourceMetadata: t.Union([t.String(), t.Null()]),
		createdBy: t.String({ minLength: 1 }),
		createdAt: t.Number(),
		updatedAt: t.Number(),
		status: t.Union([t.Literal("ready"), t.Literal("pending")]),
	}),
	recording: t.Nullable(recordingOutlineSchema),
	recordingUnavailableReason: t.Nullable(t.String({ minLength: 1 })),
	comments: t.Array(
		t.Object({
			id: t.String({ minLength: 1 }),
			body: t.String({ minLength: 1 }),
			offsetMs: t.Nullable(t.Number()),
			createdBy: t.String({ minLength: 1 }),
			createdAt: t.Number(),
		}),
	),
	tags: t.Array(
		t.Object({
			id: t.String({ minLength: 1 }),
			name: t.String({ minLength: 1 }),
		}),
	),
	desktopSession: t.Union([
		t.Object({
			id: t.String({ minLength: 1 }),
			sessionId: t.String({ minLength: 1 }),
			sourceMetadata: t.Union([t.String(), t.Null()]),
			createdAt: t.Number(),
			updatedAt: t.Number(),
		}),
		t.Null(),
	]),
	artifacts: t.Array(
		t.Object({
			id: t.String({ minLength: 1 }),
			role: t.Union([
				t.Literal("recording"),
				t.Literal("session_archive"),
				t.Literal("voice"),
				t.Literal("other"),
			]),
			kind: t.String({ minLength: 1 }),
			mimeType: t.String({ minLength: 1 }),
			bytes: t.Number(),
			checksum: t.String({ minLength: 1 }),
			uploadStatus: t.String({ minLength: 1 }),
			createdAt: t.Number(),
			updatedAt: t.Number(),
			readUrl: t.Union([artifactReadUrlDebugSchema, t.Null()]),
			readUrlUnavailableReason: t.Union([t.String({ minLength: 1 }), t.Null()]),
		}),
	),
	debug: t.Object({
		llmsUrl: t.String({ minLength: 1 }),
		recommendedArtifactId: t.Union([t.String({ minLength: 1 }), t.Null()]),
		recommendedArtifactRole: t.Union([
			t.Literal("session_archive"),
			t.Literal("recording"),
			t.Null(),
		]),
		notes: t.Array(t.String({ minLength: 1 })),
	}),
});

const parseScopes = (value: string): string[] =>
	value
		.split(" ")
		.map((scope) => scope.trim())
		.filter(Boolean);

const normalizeAiTokenVersion = (value: string): "v1" | "v2" =>
	value === "v2" ? "v2" : "v1";

const deriveEvidenceStatus = (
	artifacts: { uploadStatus: string }[],
): "ready" | "pending" =>
	artifacts.length > 0 &&
	artifacts.every((artifact) => artifact.uploadStatus === "uploaded")
		? "ready"
		: "pending";

const resolveExternalOrigin = (request: Request, apiOrigin?: string) => {
	if (apiOrigin) return apiOrigin;
	const url = new URL(request.url);
	return `${url.protocol}//${url.host}`;
};

const listComments = (db: BackendDb, evidenceId: string) =>
	db.query.evidenceComments.findMany({
		where: eq(evidenceComments.evidenceId, evidenceId),
		columns: { id: true, body: true, createdBy: true, createdAt: true },
		orderBy: asc(evidenceComments.createdAt),
	});

const listAssignedTags = (db: BackendDb, evidenceId: string) =>
	db
		.select({
			id: organizationEvidenceTags.id,
			name: organizationEvidenceTags.name,
		})
		.from(evidenceTagAssignments)
		.innerJoin(
			organizationEvidenceTags,
			eq(organizationEvidenceTags.id, evidenceTagAssignments.tagId),
		)
		.where(eq(evidenceTagAssignments.evidenceId, evidenceId))
		.orderBy(asc(organizationEvidenceTags.name));

const markerOffsetMs = (
	body: string,
	durationMs: number | null,
): number | null => {
	const seconds = commentMoment(
		body,
		durationMs === null ? Number.POSITIVE_INFINITY : durationMs / 1000,
	);
	return seconds === null ? null : seconds * 1000;
};

const openRecording = async (
	db: BackendDb,
	storageRegistry: StorageRegistry,
	input: Parameters<typeof openAiEvidence>[1],
) => {
	const access = await openAiEvidence(db, input);
	if (!access.ok) return access;
	const read = await readSessionArchive(
		storageRegistry,
		await listAiEvidenceArtifacts(db, access.evidence.id),
	);
	if (read.ok) return read;
	return {
		ok: false,
		status: 409,
		code: "SESSION_ARCHIVE_UNAVAILABLE",
		message: `The recorded events cannot be read: ${read.reason}`,
	} as const;
};

const mapTokenSummary = (token: {
	id: string;
	label: string;
	tokenSecret: string | null;
	tokenVersion: string;
	tokenPrefix: string;
	scopes: string;
	createdAt: number;
	expiresAt: number | null;
	lastUsedAt: number | null;
	revokedAt: number | null;
}) => ({
	id: token.id,
	label: token.label,
	token: token.tokenSecret,
	tokenVersion: normalizeAiTokenVersion(token.tokenVersion),
	tokenPrefix: token.tokenPrefix,
	scopes: parseScopes(token.scopes),
	createdAt: token.createdAt,
	expiresAt: token.expiresAt,
	lastUsedAt: token.lastUsedAt,
	revokedAt: token.revokedAt,
});

export const createAiRoutes = (auth: ClerkAuthPlugin) =>
	new Elysia({ name: "ai-routes" })
		.use(auth)
		.get(
			"/llms.txt",
			{
				detail: {
					tags: ["ai"],
					summary:
						"Returns the guide for agents that read, mark or record evidence",
				},
			},
			({ request, runtime, set }) => {
				set.headers["content-type"] = "text/plain; charset=utf-8";
				return buildAgentGuide(
					resolveExternalOrigin(request, runtime.apiOrigin),
				);
			},
		)
		.guard({ auth: true }, (app) =>
			app
				.beforeHandle(({ authContext, requestId, set }) => {
					if (authContext.tokenType === "clerk") return;
					set.status = 403;
					return createApiError(
						requestId,
						"AI_TOKEN_HUMAN_SESSION_REQUIRED",
						"Sign in to Jittle Lamp to manage AI access tokens",
						403,
					);
				})
				.post(
					"/ai/access-tokens",
					{
						body: createAiTokenBodySchema,
						detail: {
							tags: ["ai"],
							summary:
								"Issues an evidence debug or MCP access token for this account",
						},
						response: {
							200: createAiAccessTokenResponseSchema,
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
						if (!authContext.localUserId) {
							set.status = 403;
							return createApiError(
								requestId,
								"AI_TOKEN_ACCOUNT_REQUIRED",
								"Only workspace accounts can issue AI access tokens",
								403,
							);
						}

						const mcpAccess = body.access === "mcp";
						const label =
							body.label?.trim() ||
							(mcpAccess ? "AI MCP client" : "AI evidence debugger");
						const days = Math.trunc(
							body.expiresInDays ?? DEFAULT_AI_TOKEN_EXPIRES_IN_DAYS,
						);
						const expiresAt = body.permanent
							? null
							: Date.now() + days * 24 * 60 * 60 * 1000;
						return createAiAccessToken(db, {
							userId: authContext.localUserId,
							label,
							expiresAt,
							scopes: mcpAccess
								? [AI_ACCESS_TOKEN_SCOPE, AI_MCP_TOKEN_SCOPE]
								: [AI_ACCESS_TOKEN_SCOPE],
						});
					},
				)
				.get(
					"/ai/access-tokens",
					{
						detail: {
							tags: ["ai"],
							summary: "Lists AI access tokens for this account",
						},
						response: {
							200: listAiAccessTokensResponseSchema,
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
								"AI_TOKEN_ACCOUNT_REQUIRED",
								"Only workspace accounts can list AI access tokens",
								403,
							);
						}

						const rows = await db.query.aiAccessTokens.findMany({
							where: eq(aiAccessTokens.userId, authContext.localUserId),
							columns: {
								id: true,
								label: true,
								tokenSecret: true,
								tokenVersion: true,
								tokenPrefix: true,
								scopes: true,
								createdAt: true,
								expiresAt: true,
								lastUsedAt: true,
								revokedAt: true,
							},
							orderBy: desc(aiAccessTokens.createdAt),
						});

						return { accessTokens: rows.map(mapTokenSummary) };
					},
				)
				.delete(
					"/ai/access-tokens/:id",
					{
						params: aiTokenParamsSchema,
						detail: {
							tags: ["ai"],
							summary: "Revokes an AI access token for this account",
						},
						response: {
							200: revokeAiAccessTokenResponseSchema,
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
								"AI_TOKEN_ACCOUNT_REQUIRED",
								"Only workspace accounts can revoke AI access tokens",
								403,
							);
						}

						const revokedAt = Date.now();
						const revoked = await revokeAiAccessToken(db, {
							tokenId: params.id,
							userId: authContext.localUserId,
						});
						if (!revoked) {
							set.status = 404;
							return createApiError(
								requestId,
								"AI_TOKEN_NOT_FOUND",
								"AI access token not found",
								404,
							);
						}

						return { accessToken: { id: params.id, revokedAt } };
					},
				),
		)
		.get(
			"/ai/evidences/:id/debug",
			{
				params: evidenceDebugParamsSchema,
				query: evidenceDebugQuerySchema,
				detail: {
					tags: ["ai"],
					summary:
						"Returns AI-oriented evidence, session, and artifact debug context",
				},
				response: {
					200: aiEvidenceDebugResponseSchema,
					401: apiErrorSchema,
					403: apiErrorSchema,
					404: apiErrorSchema,
					500: apiErrorSchema,
					503: apiErrorSchema,
				},
			},
			async ({
				storageRegistry,
				db,
				params,
				query,
				request,
				requestId,
				runtime,
				set,
			}) => {
				if (!db) {
					set.status = 503;
					return createDbUnavailableError(requestId);
				}

				const access = await openAiEvidence(db, {
					request,
					evidenceId: params.id,
					orgId: query.orgId,
				});
				if (!access.ok) {
					set.status = access.status;
					return createApiError(
						requestId,
						access.code,
						access.message,
						access.status,
					);
				}
				const { evidence, token: aiToken } = access;

				const [organization, desktopSession, artifacts, comments, tags] =
					await Promise.all([
						db.query.organizations.findFirst({
							where: eq(organizations.id, evidence.orgId),
							columns: { id: true, name: true },
						}),
						db.query.desktopRecordingSessions.findFirst({
							where: eq(desktopRecordingSessions.evidenceId, evidence.id),
							columns: {
								id: true,
								sessionId: true,
								sourceMetadata: true,
								createdAt: true,
								updatedAt: true,
							},
						}),
						listAiEvidenceArtifacts(db, evidence.id),
						listComments(db, evidence.id),
						listAssignedTags(db, evidence.id),
					]);

				if (!organization) {
					set.status = 404;
					return createApiError(
						requestId,
						"ORGANIZATION_NOT_FOUND",
						"Evidence organization not found",
						404,
					);
				}

				const includeReadUrls = query.includeReadUrls !== false;
				const debugArtifacts = await Promise.all(
					artifacts.map(async (artifact) => {
						const role = classifyArtifactRole(artifact);
						if (!includeReadUrls) {
							return {
								...artifact,
								s3Key: undefined,
								role,
								readUrl: null,
								readUrlUnavailableReason: "read_urls_disabled",
							};
						}
						if (artifact.uploadStatus !== "uploaded") {
							return {
								...artifact,
								s3Key: undefined,
								role,
								readUrl: null,
								readUrlUnavailableReason: "artifact_not_uploaded",
							};
						}
						const storage = await storageRegistry
							.forArtifact(artifact)
							.catch(() => null);
						if (!storage) {
							return {
								...artifact,
								s3Key: undefined,
								role,
								readUrl: null,
								readUrlUnavailableReason: "artifact_storage_removed",
							};
						}
						if (!canSignReadUrls(storage)) {
							return {
								...artifact,
								s3Key: undefined,
								role,
								readUrl: null,
								readUrlUnavailableReason: "s3_storage_not_configured",
							};
						}

						const signed = await storage.createReadUrl({
							key: artifact.s3Key,
							responseContentType: artifact.mimeType,
						});
						return {
							...artifact,
							s3Key: undefined,
							role,
							readUrl: {
								url: signed.url,
								expiresAt: signed.expiresAt,
								renewAfterMs: Math.max(30_000, signed.ttlSeconds * 1000 * 0.7),
							},
							readUrlUnavailableReason: null,
						};
					}),
				);

				const archiveRead = await readSessionArchive(
					storageRegistry,
					artifacts,
				);
				const recording = archiveRead.ok
					? outlineRecording(archiveRead.archive)
					: null;

				const recommended =
					debugArtifacts.find(
						(artifact) => artifact.role === "session_archive",
					) ??
					debugArtifacts.find((artifact) => artifact.role === "recording") ??
					null;
				const notes = [
					"Start from recording.problems and recording.steps, then read single events from /ai/evidences/{id}/events.",
					"Use the recording artifact only when visual playback is needed to confirm behavior.",
				];
				if (!desktopSession) {
					notes.push(
						"No desktop recording session row is linked to this evidence.",
					);
				}
				if (!includeReadUrls) {
					notes.push(
						"Read URLs were disabled by query; call again without includeReadUrls=false to fetch artifacts.",
					);
				}

				return {
					access: {
						tokenId: aiToken.id,
						tokenLabel: aiToken.label,
						userId: aiToken.userId,
						scopes: aiToken.scopes,
						canAnnotate: aiToken.scopes.includes(AI_MCP_TOKEN_SCOPE),
					},
					organization,
					evidence: {
						...evidence,
						teamId: undefined,
						url: runtime.webAppOrigin
							? `${runtime.webAppOrigin}/evidence/${evidence.id}`
							: null,
						status: deriveEvidenceStatus(artifacts),
					},
					recording,
					recordingUnavailableReason: archiveRead.ok
						? null
						: archiveRead.reason,
					comments: comments.map((comment) => ({
						...comment,
						offsetMs: markerOffsetMs(
							comment.body,
							recording?.durationMs ?? null,
						),
					})),
					tags,
					desktopSession: desktopSession ?? null,
					artifacts: debugArtifacts,
					debug: {
						llmsUrl: `${resolveExternalOrigin(request, runtime.apiOrigin)}/llms.txt`,
						recommendedArtifactId: recommended?.id ?? null,
						recommendedArtifactRole:
							recommended?.role === "session_archive" ||
							recommended?.role === "recording"
								? recommended.role
								: null,
						notes,
					},
				};
			},
		)
		.get(
			"/ai/evidences/:id/events",
			{
				params: evidenceDebugParamsSchema,
				query: evidenceEventsQuerySchema,
				detail: {
					tags: ["ai"],
					summary:
						"Lists recorded actions, requests, console output and spoken lines",
				},
				response: {
					200: evidenceEventsResponseSchema,
					401: apiErrorSchema,
					403: apiErrorSchema,
					404: apiErrorSchema,
					409: apiErrorSchema,
					500: apiErrorSchema,
					503: apiErrorSchema,
				},
			},
			async ({
				storageRegistry,
				db,
				params,
				query,
				request,
				requestId,
				set,
			}) => {
				if (!db) {
					set.status = 503;
					return createDbUnavailableError(requestId);
				}
				const opened = await openRecording(db, storageRegistry, {
					request,
					evidenceId: params.id,
					orgId: query.orgId,
				});
				if (!opened.ok) {
					set.status = opened.status;
					return createApiError(
						requestId,
						opened.code,
						opened.message,
						opened.status,
					);
				}

				const events = listRecordingEvents(opened.archive, {
					section: query.section ?? null,
					stepId: query.stepId ?? null,
					query: query.q ?? "",
					problemsOnly: query.problems ?? false,
					fromMs: query.fromMs ?? null,
					toMs: query.toMs ?? null,
				});
				const offset = query.offset ?? 0;
				const end = offset + (query.limit ?? DEFAULT_EVENT_PAGE_SIZE);
				return {
					evidenceId: params.id,
					total: events.length,
					offset,
					nextOffset: end < events.length ? end : null,
					events: events.slice(offset, end),
				};
			},
		)
		.get(
			"/ai/evidences/:id/events/:eventId",
			{
				params: t.Object({
					id: t.String({ minLength: 1 }),
					eventId: t.String({ minLength: 1 }),
				}),
				query: t.Object({ orgId: t.Optional(t.String({ minLength: 1 })) }),
				detail: {
					tags: ["ai"],
					summary: "Returns one recorded event with headers and bodies",
				},
				response: {
					200: evidenceEventResponseSchema,
					401: apiErrorSchema,
					403: apiErrorSchema,
					404: apiErrorSchema,
					409: apiErrorSchema,
					500: apiErrorSchema,
					503: apiErrorSchema,
				},
			},
			async ({
				storageRegistry,
				db,
				params,
				query,
				request,
				requestId,
				set,
			}) => {
				if (!db) {
					set.status = 503;
					return createDbUnavailableError(requestId);
				}
				const opened = await openRecording(db, storageRegistry, {
					request,
					evidenceId: params.id,
					orgId: query.orgId,
				});
				if (!opened.ok) {
					set.status = opened.status;
					return createApiError(
						requestId,
						opened.code,
						opened.message,
						opened.status,
					);
				}

				const event = readRecordingEvent(opened.archive, params.eventId);
				if (!event) {
					set.status = 404;
					return createApiError(
						requestId,
						"EVIDENCE_EVENT_NOT_FOUND",
						"This recording has no event with that id",
						404,
					);
				}
				return { evidenceId: params.id, event };
			},
		);
