import { and, eq, isNull } from "drizzle-orm";
import { Elysia } from "elysia";
import type { Logger } from "pino";
import { z } from "zod/v4";

import type { RuntimeConfig, SlackAppConfig } from "../config/runtime";
import { evidences, slackInstallations, slackUserLinks } from "../db/schema";
import {
	HttpError,
	handleTestRoute,
	parseInput,
	requireDb,
	requireTestPermission,
	resolveTestActor,
} from "../http/test-http";
import type { ClerkAuthPlugin } from "../plugins/clerk-auth";
import type { ArchiveCompactor } from "../services/archive-compaction";
import {
	createEvidencePlayback,
	loadPlaybackEvidence,
} from "../services/evidence-playback";
import { createEvidencePolicy } from "../services/evidence-policy";
import {
	evidenceActivityEntity,
	getRequestIpAddress,
	recordOrganizationActivity,
} from "../services/organization-activity";
import { createSlackApi, type SlackApi } from "../services/slack-api";
import {
	findSlackBotToken,
	listSlackInstallations,
	markSlackInstallationRevoked,
	removeSlackInstallation,
	SLACK_BOT_SCOPES,
	saveSlackInstallation,
} from "../services/slack-installations";
import {
	isValidSlackSignature,
	isValidSlackThumbnailSignature,
	type SlackEmbedToken,
	signSlackIdentityState,
	signSlackInstallState,
	verifySlackConnectState,
	verifySlackEmbedToken,
	verifySlackIdentityState,
	verifySlackInstallState,
} from "../services/slack-tokens";
import {
	presentEvidenceDetails,
	type SlackUnfurlDeps,
	slackEventEnvelopeSchema,
	unfurlAfterConnect,
	unfurlSharedLinks,
} from "../services/slack-unfurls";
import type { StorageRegistry } from "../services/storage-registry";
import { createTestSecrets, type KeyProvider } from "../services/test-config";
import type { BackendDb } from "../services/user-provisioning";
import { readBodyCapped } from "../services/window-limiter";

// The Slack app that shows evidence links as Work Objects (services/slack-unfurls.ts):
// installing it into a workspace, connecting a Slack user to their Jittle Lamp account, and the
// signed endpoints Slack calls (events, interactions, thumbnails).

type Ctx = {
	db: BackendDb | null;
	request: Request;
	requestId: string;
	requestLogger: Logger;
	runtime: RuntimeConfig;
	keyProvider: KeyProvider;
	set: { status?: number | string; headers: Record<string, unknown> };
};

type SlackSetup = {
	slack: SlackAppConfig;
	appSecret: string;
	webOrigin: string;
	apiOrigin: string;
};

const SLACK_MAX_BODY_BYTES = 1024 * 1024;
const SETTINGS_PATH = "/test-cases/settings/slack";
const CONNECT_PATH = "/integrations/slack/connect";
const THUMBNAIL_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

const trimOrigin = (origin: string) => origin.replace(/\/+$/, "");

const requireSlackSetup = (
	ctx: Pick<Ctx, "runtime" | "request">,
): SlackSetup => {
	const { slack, secret, webAppOrigin } = ctx.runtime;
	// Without the Slack app credentials the routes have nothing to talk to.
	if (!slack) {
		throw new HttpError(
			503,
			"SLACK_NOT_CONFIGURED",
			"The Slack app is not configured on this server",
		);
	}
	// States, thumbnails and connect links are signed with APP_SECRET.
	if (!secret) {
		throw new HttpError(
			503,
			"SLACK_NOT_CONFIGURED",
			"APP_SECRET is required for the Slack app",
		);
	}
	// Slack previews link to the web app and only match its evidence URLs.
	if (!webAppOrigin) {
		throw new HttpError(
			503,
			"SLACK_NOT_CONFIGURED",
			"WEB_APP_ORIGIN is required for the Slack app",
		);
	}
	return {
		slack,
		appSecret: secret,
		webOrigin: trimOrigin(webAppOrigin),
		apiOrigin: trimOrigin(
			ctx.runtime.apiOrigin ?? new URL(ctx.request.url).origin,
		),
	};
};

// Slack sends the browser back to the web app, which finishes each flow with the signed-in
// session, so a flow started by one Jittle Lamp user cannot be completed as another.
const installRedirectUri = (setup: SlackSetup) =>
	`${setup.webOrigin}${SETTINGS_PATH}`;
const connectRedirectUri = (setup: SlackSetup) =>
	`${setup.webOrigin}${CONNECT_PATH}`;

const unfurlDeps = (
	ctx: Ctx,
	db: BackendDb,
	setup: SlackSetup,
	slackApi: SlackApi,
): SlackUnfurlDeps => ({
	db,
	runtime: ctx.runtime,
	secrets: createTestSecrets({ db, keyProvider: ctx.keyProvider }),
	slackApi,
	appSecret: setup.appSecret,
	apiOrigin: setup.apiOrigin,
	webOrigin: setup.webOrigin,
});

// Slack signs every request it sends; the signature is the authentication.
const readSignedSlackBody = async (
	ctx: Ctx,
	setup: SlackSetup,
): Promise<Uint8Array> => {
	const raw = await readBodyCapped(ctx.request, SLACK_MAX_BODY_BYTES);
	// Slack payloads are small; a larger body is not from Slack.
	if (!raw) {
		throw new HttpError(413, "SLACK_BODY_TOO_LARGE", "Payload too large");
	}
	const signed = isValidSlackSignature({
		signingSecret: setup.slack.signingSecret,
		headers: ctx.request.headers,
		raw,
		nowMs: Date.now(),
	});
	// Unsigned, wrongly signed or replayed.
	if (!signed) {
		throw new HttpError(
			401,
			"SLACK_SIGNATURE_INVALID",
			"Slack request signature is invalid",
		);
	}
	return raw;
};

const urlVerificationSchema = z.object({
	type: z.literal("url_verification"),
	challenge: z.string(),
});

const installationIdParams = z.object({ id: z.string().min(1) });
const connectStateQuery = z.object({ state: z.string().min(1) });
const oauthCodeBody = z.object({
	code: z.string().min(1),
	state: z.string().min(1),
});
// Sign in with Slack (openid.connect.userInfo) names the account with these claims.
const slackIdentitySchema = z.object({
	"https://slack.com/user_id": z.string().min(1),
	"https://slack.com/team_id": z.string().min(1),
});
const embedQuery = z.object({ token: z.string().min(1) });

const thumbnailQuery = z.object({
	expires: z.coerce.number().int(),
	signature: z.string().min(1),
});

const connectExpired = () =>
	new HttpError(
		400,
		"SLACK_CONNECT_EXPIRED",
		"This Slack connect link has expired. Share the link in Slack again to get a new one.",
	);

// Work Slack asks for runs after the 200: Slack retries an event that is not acknowledged
// within three seconds.
const runSlackEvent = (
	logger: Logger,
	eventType: string,
	work: () => Promise<void>,
) => {
	void work().catch((error: unknown) => {
		logger.error(
			{ event: "slack.event.failed", slackEventType: eventType, err: error },
			"failed to handle a Slack event",
		);
	});
};

const dispatchSlackEvent = (
	ctx: Ctx,
	deps: SlackUnfurlDeps,
	payload: unknown,
) => {
	const envelope = slackEventEnvelopeSchema.parse(payload);
	const eventType = envelope.event.type;
	if (eventType === "link_shared") {
		runSlackEvent(ctx.requestLogger, eventType, () =>
			unfurlSharedLinks(deps, envelope),
		);
		return;
	}
	if (eventType === "entity_details_requested") {
		runSlackEvent(ctx.requestLogger, eventType, () =>
			presentEvidenceDetails(deps, envelope),
		);
		return;
	}
	if (eventType === "app_uninstalled") {
		runSlackEvent(ctx.requestLogger, eventType, () =>
			markSlackInstallationRevoked(deps.db, envelope.team_id),
		);
		return;
	}
	// Slack also reports user tokens (from Sign in with Slack) here; only a revoked bot token
	// ends the installation.
	if (eventType === "tokens_revoked" && hasRevokedBotToken(envelope.event)) {
		runSlackEvent(ctx.requestLogger, eventType, () =>
			markSlackInstallationRevoked(deps.db, envelope.team_id),
		);
	}
};

const tokensRevokedSchema = z.object({
	tokens: z.object({ bot: z.array(z.string()).optional() }),
});

const hasRevokedBotToken = (event: unknown): boolean => {
	const parsed = tokensRevokedSchema.safeParse(event);
	// Not the documented shape: nothing to act on.
	if (!parsed.success) return false;
	return (parsed.data.tokens.bot ?? []).length > 0;
};

export const createSlackRoutes = (
	auth: ClerkAuthPlugin,
	options: { fetchImpl?: typeof fetch } = {},
) => {
	const slackApi = createSlackApi(options.fetchImpl ?? fetch);
	return (
		new Elysia({ name: "slack-routes" })
			.use(auth)
			.get("/integrations/slack/installations", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const who = await resolveTestActor(ctx);
					await requireTestPermission(db, who, "test_config.manage");
					return {
						configured: Boolean(ctx.runtime.slack),
						installations: await listSlackInstallations(db, who.orgId),
					};
				}),
			)
			.post("/integrations/slack/installations/authorize", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					const who = await resolveTestActor(ctx);
					await requireTestPermission(db, who, "test_config.manage");
					const state = await signSlackInstallState(setup.appSecret, {
						orgId: who.orgId,
						userId: who.userId,
					});
					const query = new URLSearchParams({
						client_id: setup.slack.clientId,
						scope: SLACK_BOT_SCOPES.join(","),
						redirect_uri: installRedirectUri(setup),
						state,
					});
					return {
						url: `https://slack.com/oauth/v2/authorize?${query.toString()}`,
					};
				}),
			)
			// The settings page posts the code Slack sent back. The state must have been issued to
			// this same user in this same organisation.
			.post("/integrations/slack/installations", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					const who = await resolveTestActor(ctx);
					await requireTestPermission(db, who, "test_config.manage");
					const body = parseInput(oauthCodeBody, ctx.body);
					const state = await verifySlackInstallState(
						setup.appSecret,
						body.state,
					);
					// Expired (ten minutes), forged, or started by someone else.
					if (
						!state ||
						state.userId !== who.userId ||
						state.orgId !== who.orgId
					) {
						throw new HttpError(
							400,
							"SLACK_INSTALL_EXPIRED",
							"This Slack install link has expired or was started by someone else. Start again with Add to Slack.",
						);
					}
					const oauthResponse = await slackApi.exchangeCode("oauth.v2.access", {
						clientId: setup.slack.clientId,
						clientSecret: setup.slack.clientSecret,
						code: body.code,
						redirectUri: installRedirectUri(setup),
					});
					const installation = await saveSlackInstallation(
						{
							db,
							secrets: createTestSecrets({ db, keyProvider: ctx.keyProvider }),
						},
						{ orgId: who.orgId, userId: who.userId, oauthResponse },
					);
					await recordOrganizationActivity(db, {
						organizationId: who.orgId,
						actorUserId: who.userId,
						action: "slack.installed",
						entity: { type: "slack_installation", id: installation.id },
						message: `Added the Slack app to ${installation.teamName ?? installation.teamId}`,
					});
					return { installation };
				}),
			)
			.delete("/integrations/slack/installations/:id", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const who = await resolveTestActor(ctx);
					await requireTestPermission(db, who, "test_config.manage");
					const { id } = parseInput(installationIdParams, ctx.params);
					const removed = await removeSlackInstallation(
						{
							db,
							secrets: createTestSecrets({ db, keyProvider: ctx.keyProvider }),
							slackApi,
						},
						{ orgId: who.orgId, installationId: id },
					);
					// Not this organisation's install, or already removed.
					if (!removed) {
						throw new HttpError(
							404,
							"SLACK_INSTALLATION_NOT_FOUND",
							"Slack workspace not found",
						);
					}
					await recordOrganizationActivity(db, {
						organizationId: who.orgId,
						actorUserId: who.userId,
						action: "slack.removed",
						entity: { type: "slack_installation", id: removed.id },
						message: `Removed the Slack app from ${removed.teamName ?? removed.teamId}`,
					});
					return { id: removed.id, removed: true };
				}),
			)
			// The connect page shows which Slack account is about to be linked before it is.
			.get("/integrations/slack/connect", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					await resolveTestActor(ctx);
					const { state: token } = parseInput(connectStateQuery, ctx.query);
					const state = await verifySlackConnectState(setup.appSecret, token);
					// Expired (fifteen minutes) or forged.
					if (!state) throw connectExpired();
					const installation = await db.query.slackInstallations.findFirst({
						where: (table) =>
							and(eq(table.teamId, state.teamId), isNull(table.revokedAt)),
						columns: { teamName: true },
					});
					const botToken = await findSlackBotToken(
						{
							db,
							secrets: createTestSecrets({ db, keyProvider: ctx.keyProvider }),
						},
						state.teamId,
					);
					// The workspace removed the app since the link was made.
					if (!installation || !botToken) {
						throw new HttpError(
							404,
							"SLACK_INSTALLATION_NOT_FOUND",
							"Jittle Lamp is no longer installed in this Slack workspace",
						);
					}
					const profile = await slackApi.call("users.info", botToken, {
						user: state.slackUserId,
					});
					return {
						teamName: installation.teamName,
						slackUser: slackUserSummary(profile),
					};
				}),
			)
			// Step 1: the signed-in Jittle Lamp user confirms; Slack then has them sign in, so the
			// link is saved only for the Slack account the prompt was sent to.
			.post("/integrations/slack/connect", (ctx) =>
				handleTestRoute(ctx, async () => {
					const setup = requireSlackSetup(ctx);
					const who = await resolveTestActor(ctx);
					const { state: token } = parseInput(connectStateQuery, ctx.body);
					const state = await verifySlackConnectState(setup.appSecret, token);
					// Expired (fifteen minutes) or forged.
					if (!state) throw connectExpired();
					const identityState = await signSlackIdentityState(setup.appSecret, {
						...state,
						userId: who.userId,
					});
					const query = new URLSearchParams({
						response_type: "code",
						scope: "openid",
						client_id: setup.slack.clientId,
						redirect_uri: connectRedirectUri(setup),
						state: identityState,
						team: state.teamId,
					});
					return {
						url: `https://slack.com/openid/connect/authorize?${query.toString()}`,
					};
				}),
			)
			// Step 2: the connect page posts the code from Sign in with Slack.
			.post("/integrations/slack/connect/complete", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					const who = await resolveTestActor(ctx);
					const body = parseInput(oauthCodeBody, ctx.body);
					const state = await verifySlackIdentityState(
						setup.appSecret,
						body.state,
					);
					// Expired (ten minutes), forged, or confirmed by another Jittle Lamp user.
					if (!state || state.userId !== who.userId) throw connectExpired();
					const tokens = await slackApi.exchangeCode("openid.connect.token", {
						clientId: setup.slack.clientId,
						clientSecret: setup.slack.clientSecret,
						code: body.code,
						redirectUri: connectRedirectUri(setup),
					});
					const identity = slackIdentitySchema.parse(
						await slackApi.call(
							"openid.connect.userInfo",
							z.object({ access_token: z.string().min(1) }).parse(tokens)
								.access_token,
							{},
						),
					);
					// Signed in to Slack as someone other than the person the prompt was sent to,
					// for example from a forwarded link.
					if (
						identity["https://slack.com/user_id"] !== state.slackUserId ||
						identity["https://slack.com/team_id"] !== state.teamId
					) {
						throw new HttpError(
							403,
							"SLACK_IDENTITY_MISMATCH",
							"This connect link was made for another Slack account. Share the evidence link in Slack yourself to get your own.",
						);
					}
					await db
						.insert(slackUserLinks)
						.values({
							teamId: state.teamId,
							slackUserId: state.slackUserId,
							userId: who.userId,
						})
						.onConflictDoUpdate({
							target: [slackUserLinks.teamId, slackUserLinks.slackUserId],
							set: { userId: who.userId, updatedAt: Date.now() },
						});
					await unfurlAfterConnect(unfurlDeps(ctx, db, setup, slackApi), {
						state,
						userId: who.userId,
					});
					return { connected: true };
				}),
			)
			.post("/integrations/slack/events", { parse: "none" }, (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					const raw = await readSignedSlackBody(ctx, setup);
					const payload: unknown = JSON.parse(
						Buffer.from(raw).toString("utf8"),
					);
					const verification = urlVerificationSchema.safeParse(payload);
					// Slack checks the request URL once when it is saved in the app settings.
					if (verification.success) {
						return { challenge: verification.data.challenge };
					}
					dispatchSlackEvent(
						ctx,
						unfurlDeps(ctx, db, setup, slackApi),
						payload,
					);
					return { ok: true };
				}),
			)
			// Work Object buttons open URLs themselves; Slack still posts the click here and
			// refuses details panes when the app has no interactivity URL.
			.post("/integrations/slack/interactions", { parse: "none" }, (ctx) =>
				handleTestRoute(ctx, async () => {
					const setup = requireSlackSetup(ctx);
					await readSignedSlackBody(ctx, setup);
					return { ok: true };
				}),
			)
			// Slack fetches card thumbnails without our login, so the URL itself is signed.
			.get("/integrations/slack/thumbnails/:evidenceId", (ctx) =>
				handleTestRoute(ctx, async () => {
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					const evidenceId = String(ctx.params.evidenceId ?? "");
					const query = parseInput(thumbnailQuery, ctx.query);
					const signed = isValidSlackThumbnailSignature({
						appSecret: setup.appSecret,
						evidenceId,
						expiresAt: query.expires,
						signature: query.signature,
						nowMs: Date.now(),
					});
					// Expired or not signed by us.
					if (!signed) {
						throw new HttpError(
							404,
							"SLACK_THUMBNAIL_NOT_FOUND",
							"Thumbnail not found",
						);
					}
					const evidence = await db.query.evidences.findFirst({
						where: and(
							eq(evidences.id, evidenceId),
							isNull(evidences.deletedAt),
						),
						columns: { thumbnailBase64: true, thumbnailMimeType: true },
					});
					const mimeType = evidence?.thumbnailMimeType ?? null;
					// Deleted evidence, no thumbnail, or a type a browser could run as a page.
					if (
						!evidence?.thumbnailBase64 ||
						!mimeType ||
						!THUMBNAIL_MIME_TYPES.has(mimeType)
					) {
						throw new HttpError(
							404,
							"SLACK_THUMBNAIL_NOT_FOUND",
							"Thumbnail not found",
						);
					}
					return new Response(Buffer.from(evidence.thumbnailBase64, "base64"), {
						headers: {
							"content-type": mimeType,
							// Never cached past the signed URL's own expiry.
							"cache-control": `public, max-age=${thumbnailCacheSeconds(query.expires)}`,
							"x-content-type-options": "nosniff",
						},
					});
				}),
			)
			// The player in a Slack details pane (services/slack-unfurls.ts viewerPlayer). Slack
			// loads it without our login, so the signed link names the viewer, checked again here.
			.get("/integrations/slack/embeds/playback", (ctx) =>
				handleTestRoute(ctx, async () => {
					ctx.set.headers["cache-control"] = "private, no-store";
					const db = requireDb(ctx.db);
					const setup = requireSlackSetup(ctx);
					const query = parseInput(embedQuery, ctx.query);
					const viewer = await verifySlackEmbedToken(
						setup.appSecret,
						query.token,
					);
					// Expired (10 minutes), tampered or not a player link.
					if (!viewer) {
						throw new HttpError(
							401,
							"SLACK_PLAYER_EXPIRED",
							"This player link has expired. Close the preview in Slack and open it again.",
						);
					}
					return loadSlackPlayback(ctx, db, viewer);
				}),
			)
	);
};

type PlaybackCtx = Ctx & {
	storageRegistry: StorageRegistry;
	archiveCompactor: ArchiveCompactor | null;
};

const playerUnavailable = () =>
	new HttpError(
		403,
		"SLACK_PLAYER_FORBIDDEN",
		"You cannot play this evidence. Open it in Jittle Lamp to check your access.",
	);

// The viewer must still be connected, the workspace must still have the app, and the
// connected Jittle Lamp account must be allowed to play the evidence, as on the web.
const isPlayerViewerConnected = async (
	db: BackendDb,
	viewer: SlackEmbedToken,
): Promise<boolean> => {
	const [link, installation] = await Promise.all([
		db.query.slackUserLinks.findFirst({
			where: and(
				eq(slackUserLinks.teamId, viewer.teamId),
				eq(slackUserLinks.slackUserId, viewer.slackUserId),
				eq(slackUserLinks.userId, viewer.userId),
			),
			columns: { id: true },
		}),
		db.query.slackInstallations.findFirst({
			where: and(
				eq(slackInstallations.teamId, viewer.teamId),
				isNull(slackInstallations.revokedAt),
			),
			columns: { id: true },
		}),
	]);
	return Boolean(link && installation);
};

const loadSlackPlayback = async (
	ctx: PlaybackCtx,
	db: BackendDb,
	viewer: SlackEmbedToken,
) => {
	// Disconnected or uninstalled since the pane was opened.
	if (!(await isPlayerViewerConnected(db, viewer))) throw playerUnavailable();
	const owner = await db.query.evidences.findFirst({
		where: and(
			eq(evidences.id, viewer.evidenceId),
			isNull(evidences.deletedAt),
		),
		columns: { orgId: true, teamId: true },
	});
	// Deleted since the pane was opened.
	if (!owner) {
		throw new HttpError(404, "EVIDENCE_NOT_FOUND", "Evidence not found");
	}
	const canPlay = await createEvidencePolicy().canPlayEvidence(db, {
		organizationId: owner.orgId,
		teamId: owner.teamId,
		userId: viewer.userId,
	});
	// Their role or membership changed since the pane was opened.
	if (!canPlay) throw playerUnavailable();
	const evidence = await loadPlaybackEvidence(db, {
		evidenceId: viewer.evidenceId,
		orgId: owner.orgId,
	});
	// Deleted between the two reads.
	if (!evidence) {
		throw new HttpError(404, "EVIDENCE_NOT_FOUND", "Evidence not found");
	}
	const playback = await createEvidencePlayback(ctx, evidence);
	// The recording or its archive is still uploading.
	if (playback.status === "not_ready") {
		throw new HttpError(
			409,
			"EVIDENCE_NOT_READY",
			"The recording is still uploading. Try again shortly.",
		);
	}
	// The storage holding the recording cannot sign read links.
	if (playback.status === "storage_unavailable") {
		throw new HttpError(
			503,
			"ARTIFACT_STORAGE_NOT_CONFIGURED",
			"S3 artifact storage is not configured",
		);
	}
	await recordOrganizationActivity(db, {
		organizationId: owner.orgId,
		actorUserId: viewer.userId,
		action: "evidence.download_url.created",
		entity: evidenceActivityEntity(evidence.id),
		message: "Created evidence playback links for the Slack player",
		metadata: {
			artifactIds: [playback.videoArtifactId, playback.archiveArtifactId],
			slackTeamId: viewer.teamId,
		},
		ipAddress: getRequestIpAddress(ctx.request),
	});
	return playback.body;
};

const MAX_THUMBNAIL_CACHE_SECONDS = 60 * 60;

const thumbnailCacheSeconds = (expiresAt: number): number => {
	const remaining = Math.floor((expiresAt - Date.now()) / 1000);
	return Math.max(0, Math.min(MAX_THUMBNAIL_CACHE_SECONDS, remaining));
};

const slackProfileSchema = z.object({
	user: z.object({
		id: z.string(),
		name: z.string().optional(),
		real_name: z.string().optional(),
		profile: z.object({ display_name: z.string().optional() }).optional(),
	}),
});

// The name the connect page shows, so the person can tell it is their own Slack account.
const slackUserSummary = (response: unknown) => {
	const { user } = slackProfileSchema.parse(response);
	const displayName = user.profile?.display_name;
	if (displayName) return { id: user.id, name: displayName };
	if (user.real_name) return { id: user.id, name: user.real_name };
	return { id: user.id, name: user.name ?? user.id };
};
