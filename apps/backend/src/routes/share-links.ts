import { and, desc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { Elysia, t } from "elysia";

import { evidences, organizations, shareLinks } from "../db/schema";
import { PERMANENT_EXPIRY } from "../db/tables/share-links";
import {
	apiErrorSchema,
	createApiError,
	createDbUnavailableError,
} from "../http/api-error";
import {
	type ClerkAuthPlugin,
	requireSessionScope,
} from "../plugins/clerk-auth";
import type { CorePlugin } from "../plugins/core";
import {
	createEvidencePlayback,
	findPlayableEvidence,
} from "../services/evidence-playback";
import { createEvidencePolicy } from "../services/evidence-policy";
import {
	evidenceActivityEntity,
	getRequestIpAddress,
	recordOrganizationActivity,
} from "../services/organization-activity";
import type { BackendDb } from "../services/user-provisioning";
import {
	createWindowLimiter,
	type WindowLimiter,
} from "../services/window-limiter";
import { evidencePlaybackResponseSchema } from "./evidence-uploads";

const shareLinkScopeSchema = t.Union([
	t.Literal("internal"),
	t.Literal("public"),
]);

const createShareLinkBodySchema = t.Object({
	expiresInMs: t.Optional(
		t.Number({
			minimum: 0,
			maximum: 1000 * 60 * 60 * 24 * 365,
		}),
	),
	// "public" links open for anyone who has the password, without signing in.
	scope: t.Optional(shareLinkScopeSchema),
	password: t.Optional(t.String({ minLength: 8, maxLength: 128 })),
});

const evidenceIdParamsSchema = t.Object({
	id: t.String({ minLength: 1 }),
});

const shareLocatorParamsSchema = t.Object({
	locator: t.String({ minLength: 1 }),
});

const shareLinkResponseSchema = t.Object({
	shareLink: t.Object({
		id: t.String({ minLength: 1 }),
		slug: t.String({ minLength: 1 }),
		token: t.String({ minLength: 1 }),
		evidenceId: t.String({ minLength: 1 }),
		orgId: t.String({ minLength: 1 }),
		expiresAt: t.Number(),
		scope: shareLinkScopeSchema,
	}),
});

const resolvedShareLinkResponseSchema = t.Object({
	shareLink: t.Object({
		id: t.String({ minLength: 1 }),
		slug: t.String({ minLength: 1 }),
		evidenceId: t.String({ minLength: 1 }),
		orgId: t.String({ minLength: 1 }),
		expiresAt: t.Number(),
		access: t.Union([t.Literal("granted"), t.Literal("denied")]),
	}),
	organization: t.Object({
		id: t.String({ minLength: 1 }),
		name: t.String({ minLength: 1 }),
	}),
});

const revokedShareLinkResponseSchema = t.Object({
	shareLink: t.Object({
		id: t.String({ minLength: 1 }),
		revokedAt: t.Number(),
	}),
});

const shareLinkSummarySchema = t.Object({
	id: t.String({ minLength: 1 }),
	slug: t.String({ minLength: 1 }),
	evidenceId: t.String({ minLength: 1 }),
	orgId: t.String({ minLength: 1 }),
	scope: shareLinkScopeSchema,
	createdAt: t.Number(),
	expiresAt: t.Number(),
	revokedAt: t.Union([t.Number(), t.Null()]),
	createdBy: t.String({ minLength: 1 }),
});

const listShareLinksResponseSchema = t.Object({
	shareLinks: t.Array(shareLinkSummarySchema),
});

const hashToken = async (token: string): Promise<string> => {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(token),
	);
	return Array.from(new Uint8Array(digest))
		.map((value) => value.toString(16).padStart(2, "0"))
		.join("");
};

const readShareLinkScope = (scopeType: string): "internal" | "public" =>
	scopeType === "public" ? "public" : "internal";

// Argon2id through Bun; internal links have no password.
const hashSharePassword = async (
	password: string | undefined,
): Promise<string | null> => {
	if (!password) return null;
	return Bun.password.hash(password);
};

const createForbiddenPayload = (requestId: string) =>
	createApiError(
		requestId,
		"SHARE_LINK_FORBIDDEN",
		"You do not have access to this evidence share link",
		403,
	);

export const createShareLinkRoutes = (auth: ClerkAuthPlugin) =>
	new Elysia({ name: "share-link-routes" })
		.use(auth)
		.guard({ auth: true }, (app) =>
			app
				.post(
					"/evidences/:id/share-links",
					{
						params: evidenceIdParamsSchema,
						body: createShareLinkBodySchema,
						detail: {
							tags: ["evidences"],
							summary: "Creates an internal organization-scoped share link",
						},
						response: {
							200: shareLinkResponseSchema,
							401: apiErrorSchema,
							403: apiErrorSchema,
							404: apiErrorSchema,
							500: apiErrorSchema,
							503: apiErrorSchema,
						},
					},
					async ({ authContext, body, db, params, requestId, set }) => {
						if (!db) {
							set.status = 503;
							return createDbUnavailableError(requestId);
						}

						const scopeDenied = requireSessionScope(
							authContext,
							"share:write",
							requestId,
							set,
						);
						if (scopeDenied) {
							return scopeDenied;
						}

						if (!authContext.localUserId) {
							set.status = 403;
							return createForbiddenPayload(requestId);
						}

						const scope = body.scope ?? "internal";
						// People outside the organisation open a public link, so it needs a password.
						if (scope === "public" && !body.password) {
							set.status = 400;
							return createApiError(
								requestId,
								"SHARE_LINK_PASSWORD_REQUIRED",
								"A public share link needs a password",
								400,
							);
						}
						// Members open an internal link signed in; nobody would ever be asked the password.
						if (scope === "internal" && body.password) {
							set.status = 400;
							return createApiError(
								requestId,
								"SHARE_LINK_PASSWORD_NOT_ALLOWED",
								"Only public share links take a password",
								400,
							);
						}

						const evidencePolicy = createEvidencePolicy();
						const evidence = await db.query.evidences.findFirst({
							where: and(
								eq(evidences.id, params.id),
								isNull(evidences.deletedAt),
							),
							columns: { id: true, orgId: true, teamId: true },
						});
						if (!evidence) {
							set.status = 404;
							return createApiError(
								requestId,
								"EVIDENCE_NOT_FOUND",
								"Evidence not found",
								404,
							);
						}

						const canAccess = await evidencePolicy.canShareEvidence(db, {
							organizationId: evidence.orgId,
							teamId: evidence.teamId,
							userId: authContext.localUserId,
						});
						if (!canAccess) {
							set.status = 403;
							return createForbiddenPayload(requestId);
						}

						const rawToken = crypto.randomUUID();
						const now = Date.now();
						const expiresInMs = body.expiresInMs ?? 0;
						const expiresAt =
							expiresInMs === 0 ? PERMANENT_EXPIRY : now + expiresInMs;
						const tokenHash = await hashToken(rawToken);
						const passwordHash = await hashSharePassword(body.password);

						const [inserted] = await db
							.insert(shareLinks)
							.values({
								tokenHash,
								evidenceId: evidence.id,
								orgId: evidence.orgId,
								teamId: evidence.teamId,
								scopeType: scope === "public" ? "public" : "organization",
								scopeId: scope === "public" ? null : evidence.orgId,
								passwordHash,
								expiresAt,
								createdBy: authContext.localUserId,
								updatedAt: now,
							})
							.returning({
								id: shareLinks.id,
								slug: shareLinks.slug,
								evidenceId: shareLinks.evidenceId,
								orgId: shareLinks.orgId,
								expiresAt: shareLinks.expiresAt,
							});

						if (!inserted) {
							set.status = 500;
							return createApiError(
								requestId,
								"SHARE_LINK_CREATE_FAILED",
								"Failed to create share link",
								500,
							);
						}

						return {
							shareLink: {
								id: inserted.id,
								slug: inserted.slug,
								token: rawToken,
								evidenceId: inserted.evidenceId,
								orgId: inserted.orgId,
								expiresAt: inserted.expiresAt,
								scope,
							},
						};
					},
				)
				.get(
					"/evidences/:id/share-links",
					{
						params: evidenceIdParamsSchema,
						detail: {
							tags: ["evidences"],
							summary: "Lists share links for an evidence",
						},
						response: {
							200: listShareLinksResponseSchema,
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
							return createForbiddenPayload(requestId);
						}

						const evidence = await db.query.evidences.findFirst({
							where: eq(evidences.id, params.id),
							columns: { id: true, orgId: true, teamId: true },
						});
						if (!evidence) {
							set.status = 404;
							return createApiError(
								requestId,
								"EVIDENCE_NOT_FOUND",
								"Evidence not found",
								404,
							);
						}

						const evidencePolicy = createEvidencePolicy();
						const canAccess = await evidencePolicy.canViewEvidence(db, {
							organizationId: evidence.orgId,
							teamId: evidence.teamId,
							userId: authContext.localUserId,
						});
						if (!canAccess) {
							set.status = 403;
							return createForbiddenPayload(requestId);
						}

						const rows = await db
							.select({
								id: shareLinks.id,
								slug: shareLinks.slug,
								evidenceId: shareLinks.evidenceId,
								orgId: shareLinks.orgId,
								scopeType: shareLinks.scopeType,
								createdAt: shareLinks.createdAt,
								expiresAt: shareLinks.expiresAt,
								revokedAt: shareLinks.revokedAt,
								createdBy: shareLinks.createdBy,
							})
							.from(shareLinks)
							.where(eq(shareLinks.evidenceId, evidence.id))
							.orderBy(desc(shareLinks.createdAt));

						return {
							shareLinks: rows.map((row) => ({
								id: row.id,
								slug: row.slug,
								evidenceId: row.evidenceId,
								orgId: row.orgId,
								scope: readShareLinkScope(row.scopeType),
								createdAt: row.createdAt,
								expiresAt: row.expiresAt,
								revokedAt: row.revokedAt,
								createdBy: row.createdBy,
							})),
						};
					},
				)
				.get(
					"/share-links/:locator/resolve",
					{
						params: shareLocatorParamsSchema,
						detail: {
							tags: ["evidences"],
							summary:
								"Resolves internal share links for authenticated org members",
						},
						response: {
							200: resolvedShareLinkResponseSchema,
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
							return createForbiddenPayload(requestId);
						}

						const tokenHash = await hashToken(params.locator);
						const evidencePolicy = createEvidencePolicy();
						const shareLink = await db.query.shareLinks.findFirst({
							where: and(
								or(
									eq(shareLinks.slug, params.locator),
									eq(shareLinks.tokenHash, tokenHash),
								),
								or(
									eq(shareLinks.expiresAt, PERMANENT_EXPIRY),
									gt(shareLinks.expiresAt, Date.now()),
								),
								isNull(shareLinks.revokedAt),
							),
							columns: {
								id: true,
								slug: true,
								evidenceId: true,
								orgId: true,
								teamId: true,
								expiresAt: true,
								revokedAt: true,
							},
							with: {
								evidence: {
									columns: { deletedAt: true },
								},
							},
						});

						if (!shareLink || shareLink.evidence.deletedAt !== null) {
							set.status = 404;
							return createApiError(
								requestId,
								"SHARE_LINK_NOT_FOUND",
								"Share link is invalid, expired, or revoked",
								404,
							);
						}

						const organization = await db.query.organizations.findFirst({
							where: eq(organizations.id, shareLink.orgId),
							columns: { id: true, name: true },
						});
						if (!organization) {
							set.status = 404;
							return createApiError(
								requestId,
								"SHARE_LINK_NOT_FOUND",
								"Share link is invalid, expired, or revoked",
								404,
							);
						}

						const canAccess = await evidencePolicy.canViewEvidence(db, {
							organizationId: shareLink.orgId,
							teamId: shareLink.teamId,
							userId: authContext.localUserId,
						});

						return {
							shareLink: {
								id: shareLink.id,
								slug: shareLink.slug,
								evidenceId: shareLink.evidenceId,
								orgId: shareLink.orgId,
								expiresAt: shareLink.expiresAt,
								access: canAccess ? ("granted" as const) : ("denied" as const),
							},
							organization: {
								id: organization.id,
								name: organization.name,
							},
						};
					},
				)
				.post(
					"/share-links/:id/revoke",
					{
						params: evidenceIdParamsSchema,
						detail: {
							tags: ["evidences"],
							summary: "Revokes an internal share link",
						},
						response: {
							200: revokedShareLinkResponseSchema,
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

						const scopeDenied = requireSessionScope(
							authContext,
							"share:write",
							requestId,
							set,
						);
						if (scopeDenied) {
							return scopeDenied;
						}

						if (!authContext.localUserId) {
							set.status = 403;
							return createForbiddenPayload(requestId);
						}

						const shareLink = await db.query.shareLinks.findFirst({
							where: eq(shareLinks.id, params.id),
							columns: { id: true, orgId: true, teamId: true, revokedAt: true },
						});
						if (!shareLink) {
							set.status = 404;
							return createApiError(
								requestId,
								"SHARE_LINK_NOT_FOUND",
								"Share link not found",
								404,
							);
						}

						const evidencePolicy = createEvidencePolicy();
						const canAccess = await evidencePolicy.canShareEvidence(db, {
							organizationId: shareLink.orgId,
							teamId: shareLink.teamId,
							userId: authContext.localUserId,
						});
						if (!canAccess) {
							set.status = 403;
							return createForbiddenPayload(requestId);
						}

						if (shareLink.revokedAt !== null) {
							const revokedAt = shareLink.revokedAt;
							return {
								shareLink: {
									id: shareLink.id,
									revokedAt,
								},
							};
						}

						const revokedAt = Date.now();
						const [updated] = await db
							.update(shareLinks)
							.set({ revokedAt, updatedAt: revokedAt })
							.where(eq(shareLinks.id, params.id))
							.returning({
								id: shareLinks.id,
								revokedAt: shareLinks.revokedAt,
							});

						if (!updated) {
							set.status = 500;
							return createApiError(
								requestId,
								"SHARE_LINK_REVOKE_FAILED",
								"Failed to revoke share link",
								500,
							);
						}

						return {
							shareLink: {
								id: updated.id,
								revokedAt: updated.revokedAt ?? revokedAt,
							},
						};
					},
				),
		);

const publicShareSlugParamsSchema = t.Object({
	slug: t.String({ minLength: 1, maxLength: 64 }),
});

const publicShareLinkResponseSchema = t.Object({
	shareLink: t.Object({
		slug: t.String({ minLength: 1 }),
		expiresAt: t.Number(),
		scope: t.Literal("public"),
	}),
});

const unlockPublicShareLinkBodySchema = t.Object({
	password: t.String({ minLength: 1, maxLength: 128 }),
});

// Each address gets this many unlock attempts per link in a window; a viewer renews its
// playback links with the same call roughly every ten minutes.
export const PUBLIC_SHARE_UNLOCK_LIMIT = 10;
// Wrong passwords one link takes in a window from every address together. The address comes
// from forwarding headers a caller can forge, so this cap holds whatever address they claim.
// Each attempt takes a place before its password is checked, so parallel guesses count too;
// a right password gives its place back.
export const PUBLIC_SHARE_UNLOCK_LINK_FAILURE_LIMIT = 30;
const PUBLIC_SHARE_UNLOCK_WINDOW_MS = 15 * 60 * 1000;

const createShareLinkNotFoundError = (requestId: string) =>
	createApiError(
		requestId,
		"SHARE_LINK_NOT_FOUND",
		"Share link is invalid, expired, or revoked",
		404,
	);

const findActivePublicShareLink = async (db: BackendDb, slug: string) => {
	const shareLink = await db.query.shareLinks.findFirst({
		where: and(
			eq(shareLinks.slug, slug),
			eq(shareLinks.scopeType, "public"),
			isNotNull(shareLinks.passwordHash),
			or(
				eq(shareLinks.expiresAt, PERMANENT_EXPIRY),
				gt(shareLinks.expiresAt, Date.now()),
			),
			isNull(shareLinks.revokedAt),
		),
		columns: {
			id: true,
			slug: true,
			evidenceId: true,
			orgId: true,
			expiresAt: true,
			passwordHash: true,
		},
		with: {
			evidence: {
				columns: { deletedAt: true },
			},
		},
	});
	// The link is gone, or its evidence was deleted.
	if (!shareLink || shareLink.evidence.deletedAt !== null) return null;
	return shareLink;
};

/**
 * Routes for people outside the organisation: no sign-in, only the link and its password.
 * They see the recording and its timeline; comments, tags and downloads stay internal.
 */
export const createPublicShareLinkRoutes = (
	core: CorePlugin,
	options: { limiter?: WindowLimiter } = {},
) => {
	const limiter =
		options.limiter ??
		createWindowLimiter({
			limit: PUBLIC_SHARE_UNLOCK_LIMIT,
			windowMs: PUBLIC_SHARE_UNLOCK_WINDOW_MS,
		});
	const linkGuesses = createWindowLimiter({
		limit: PUBLIC_SHARE_UNLOCK_LINK_FAILURE_LIMIT,
		windowMs: PUBLIC_SHARE_UNLOCK_WINDOW_MS,
	});
	return new Elysia({ name: "public-share-link-routes" })
		.use(core)
		.get(
			"/public/share-links/:slug",
			{
				params: publicShareSlugParamsSchema,
				detail: {
					tags: ["evidences"],
					summary: "Tells whether a public share link exists and is active",
				},
				response: {
					200: publicShareLinkResponseSchema,
					404: apiErrorSchema,
					503: apiErrorSchema,
				},
			},
			async ({ db, params, requestId, set }) => {
				if (!db) {
					set.status = 503;
					return createDbUnavailableError(requestId);
				}
				const shareLink = await findActivePublicShareLink(db, params.slug);
				if (!shareLink) {
					set.status = 404;
					return createShareLinkNotFoundError(requestId);
				}
				return {
					shareLink: {
						slug: shareLink.slug,
						expiresAt: shareLink.expiresAt,
						scope: "public" as const,
					},
				};
			},
		)
		.post(
			"/public/share-links/:slug/unlock",
			{
				params: publicShareSlugParamsSchema,
				body: unlockPublicShareLinkBodySchema,
				detail: {
					tags: ["evidences"],
					summary:
						"Checks a public share link password and returns watch-only playback links",
				},
				response: {
					200: evidencePlaybackResponseSchema,
					403: apiErrorSchema,
					404: apiErrorSchema,
					409: apiErrorSchema,
					429: apiErrorSchema,
					503: apiErrorSchema,
				},
			},
			async ({
				archiveCompactor,
				body,
				db,
				params,
				request,
				requestId,
				requestLogger,
				set,
				storageRegistry,
			}) => {
				set.headers["cache-control"] = "private, no-store";
				if (!db) {
					set.status = 503;
					return createDbUnavailableError(requestId);
				}
				const ipAddress = getRequestIpAddress(request);
				// Slows down password guessing from one address.
				if (!limiter.take(`${ipAddress ?? "unknown"}:${params.slug}`)) {
					set.status = 429;
					return createApiError(
						requestId,
						"SHARE_LINK_UNLOCK_RATE_LIMITED",
						"Too many attempts. Wait a few minutes and try again.",
						429,
					);
				}
				const attemptedAt = Date.now();
				// Too many wrong passwords for this link, from any address.
				if (!linkGuesses.take(params.slug, attemptedAt)) {
					set.status = 429;
					return createApiError(
						requestId,
						"SHARE_LINK_UNLOCK_RATE_LIMITED",
						"Too many attempts. Wait a few minutes and try again.",
						429,
					);
				}
				const shareLink = await findActivePublicShareLink(db, params.slug);
				if (!shareLink?.passwordHash) {
					set.status = 404;
					return createShareLinkNotFoundError(requestId);
				}
				const passwordMatches = await Bun.password.verify(
					body.password,
					shareLink.passwordHash,
				);
				if (!passwordMatches) {
					set.status = 403;
					return createApiError(
						requestId,
						"SHARE_LINK_PASSWORD_INCORRECT",
						"The password is incorrect",
						403,
					);
				}
				linkGuesses.release(params.slug, attemptedAt);
				const evidence = await findPlayableEvidence(db, {
					evidenceId: shareLink.evidenceId,
					organizationId: shareLink.orgId,
				});
				if (!evidence) {
					set.status = 404;
					return createShareLinkNotFoundError(requestId);
				}
				const playback = await createEvidencePlayback({
					evidence,
					// Tags are the organisation's own labels; outside viewers do not see them.
					tags: [],
					storageRegistry,
					archiveCompactor,
				});
				if (!playback.ok) {
					set.status = playback.status;
					return createApiError(
						requestId,
						playback.code,
						playback.message,
						playback.status,
					);
				}
				// The audit entry is written after the response is sent; the links do not wait on it.
				void recordOrganizationActivity(db, {
					organizationId: shareLink.orgId,
					actorUserId: null,
					action: "evidence.share_link.public_opened",
					entity: evidenceActivityEntity(evidence.id),
					message: "Opened evidence through a public share link",
					metadata: {
						shareLinkId: shareLink.id,
						artifactIds: playback.artifactIds,
					},
					ipAddress,
				}).catch((error: unknown) => {
					requestLogger.warn(
						{
							event: "evidence.share_link.public_opened.activity-log-failed",
							shareLinkId: shareLink.id,
							requestId,
							err: error,
						},
						"failed to record public share link activity",
					);
				});
				return playback.body;
			},
		);
};
