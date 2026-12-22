import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod/v4";

import type { RuntimeConfig } from "../config/runtime";
import { evidences, organizations, slackUserLinks } from "../db/schema";
import { parseEvidenceStats } from "./evidence-playback";
import { createEvidencePolicy } from "./evidence-policy";
import { resolveEvidenceCreatorProfile } from "./evidence-summary";
import { findActiveShareLink } from "./share-links";
import type { SlackApi } from "./slack-api";
import { findSlackBotToken } from "./slack-installations";
import {
	SLACK_THUMBNAIL_TTL_MS,
	type SlackConnectState,
	type SlackEmbedToken,
	type SlackPendingUnfurl,
	signSlackConnectState,
	signSlackEmbedToken,
	signSlackThumbnail,
} from "./slack-tokens";
import type { TestSecrets } from "./test-config";
import type { BackendDb } from "./user-provisioning";

// Evidence links in Slack as Work Objects (docs.slack.dev/messaging/work-objects-implementation).
// The channel card is posted once for everyone in the conversation, so it is built from what the
// person who shared the link can see. The details pane is built per viewer.

export type SlackUnfurlDeps = {
	db: BackendDb;
	runtime: RuntimeConfig;
	secrets: TestSecrets;
	slackApi: SlackApi;
	appSecret: string;
	apiOrigin: string;
	webOrigin: string;
};

const WORK_OBJECT_TYPE = "slack#/entities/file";
const OPEN_EVIDENCE_ACTION_ID = "open_evidence";
// docs.slack.dev/messaging/work-objects-embeds: the card declares the player, and the details
// pane gives each viewer their own player link.
const EMBED_MIME_TYPE = "application/vnd.slack-embed";
const EMBED_PATH = "/embed/slack";
type FullSizePreview = {
	is_supported: boolean;
	mime_type: string;
	preview_url?: string;
};
const CARD_PLAYER: FullSizePreview = {
	is_supported: true,
	mime_type: EMBED_MIME_TYPE,
};
const NO_PLAYER: FullSizePreview = {
	is_supported: false,
	mime_type: EMBED_MIME_TYPE,
};
// Keeps the signed connect URL short; a message rarely links more evidence than this.
const MAX_PENDING_URLS = 5;

const linkSharedEventSchema = z.object({
	type: z.literal("link_shared"),
	channel: z.string().min(1),
	user: z.string().min(1),
	message_ts: z.string().min(1),
	unfurl_id: z.string().min(1).optional(),
	source: z.enum(["composer", "conversations_history"]).optional(),
	links: z.array(z.object({ url: z.string().min(1) })),
});

const entityDetailsEventSchema = z.object({
	type: z.literal("entity_details_requested"),
	user: z.string().min(1),
	trigger_id: z.string().min(1),
	entity_url: z.string().min(1),
});

export const slackEventEnvelopeSchema = z.object({
	type: z.literal("event_callback"),
	team_id: z.string().min(1),
	event: z.object({ type: z.string() }).passthrough(),
});
export type SlackEventEnvelope = z.infer<typeof slackEventEnvelopeSchema>;

export type EvidenceLink =
	| { kind: "evidence"; evidenceId: string }
	| { kind: "share"; locator: string };

// Links Slack sends us that point at this Jittle Lamp web app: /evidence/:id or /share/:token.
export const parseEvidenceLink = (
	url: string,
	webOrigin: string,
): EvidenceLink | null => {
	const parsed = URL.parse(url);
	// Not a URL at all.
	if (!parsed) return null;
	// Another site, or another Jittle Lamp deployment.
	if (parsed.origin !== new URL(webOrigin).origin) return null;
	const [section, id, ...rest] = parsed.pathname.split("/").filter(Boolean);
	// Deeper paths are other pages.
	if (!id || rest.length > 0) return null;
	if (section === "evidence") {
		return { kind: "evidence", evidenceId: decodeURIComponent(id) };
	}
	if (section === "share") {
		return { kind: "share", locator: decodeURIComponent(id) };
	}
	return null;
};

const findLinkedUserId = async (
	db: BackendDb,
	teamId: string,
	slackUserId: string,
): Promise<string | null> => {
	const link = await db.query.slackUserLinks.findFirst({
		where: and(
			eq(slackUserLinks.teamId, teamId),
			eq(slackUserLinks.slackUserId, slackUserId),
		),
		columns: { userId: true },
	});
	return link?.userId ?? null;
};

const loadEvidence = (db: BackendDb, evidenceId: string) =>
	db.query.evidences.findFirst({
		where: and(eq(evidences.id, evidenceId), isNull(evidences.deletedAt)),
		columns: {
			id: true,
			orgId: true,
			teamId: true,
			title: true,
			createdBy: true,
			createdAt: true,
			updatedAt: true,
			sourceMetadata: true,
			thumbnailMimeType: true,
		},
		with: {
			tags: { with: { tag: { columns: { name: true } } } },
		},
	});
type LoadedEvidence = NonNullable<Awaited<ReturnType<typeof loadEvidence>>>;

type EvidenceForViewer =
	| { status: "found"; evidence: LoadedEvidence }
	| { status: "not_found" }
	| { status: "restricted" };

const evidenceIdForLink = async (
	db: BackendDb,
	link: EvidenceLink,
): Promise<string | null> => {
	if (link.kind === "evidence") return link.evidenceId;
	const shareLink = await findActiveShareLink(db, link.locator);
	if (!shareLink) return null;
	// A public link asks for its password first; a card would show the title without it.
	if (shareLink.scopeType === "public") return null;
	return shareLink.evidenceId;
};

// The same rule as the web viewer: the Jittle Lamp user must be allowed to view the evidence.
const findEvidenceForViewer = async (
	db: BackendDb,
	userId: string,
	link: EvidenceLink,
): Promise<EvidenceForViewer> => {
	const evidenceId = await evidenceIdForLink(db, link);
	// Expired, revoked, unknown or password-protected share link.
	if (!evidenceId) return { status: "not_found" };
	const evidence = await loadEvidence(db, evidenceId);
	// Deleted or never existed.
	if (!evidence) return { status: "not_found" };
	const canView = await createEvidencePolicy().canViewEvidence(db, {
		organizationId: evidence.orgId,
		teamId: evidence.teamId,
		userId,
	});
	// The viewer is not in the evidence's organisation, or their role cannot view evidence.
	if (!canView) return { status: "restricted" };
	return { status: "found", evidence };
};

const unixSeconds = (ms: number) => Math.floor(ms / 1000);

const formatDuration = (durationMs: number): string => {
	const totalSeconds = Math.round(durationMs / 1000);
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	if (minutes === 0) return `${seconds}s`;
	return `${minutes}m ${seconds}s`;
};

const thumbnailUrl = (deps: SlackUnfurlDeps, evidenceId: string): string => {
	const expiresAt = Date.now() + SLACK_THUMBNAIL_TTL_MS;
	const signature = signSlackThumbnail(deps.appSecret, evidenceId, expiresAt);
	const query = new URLSearchParams({
		expires: String(expiresAt),
		signature,
	});
	return `${deps.apiOrigin}/integrations/slack/thumbnails/${encodeURIComponent(evidenceId)}?${query.toString()}`;
};

type CustomField = { key: string; label: string; value: string; type: string };

const tagName = (assignment: LoadedEvidence["tags"][number]) =>
	assignment.tag.name;

// Fields the channel card shows to everyone in the conversation.
const cardCustomFields = (evidence: LoadedEvidence): CustomField[] => {
	const fields: CustomField[] = [];
	const stats = parseEvidenceStats(evidence.sourceMetadata);
	if (stats.durationMs !== null) {
		fields.push({
			key: "duration",
			label: "Duration",
			value: formatDuration(stats.durationMs),
			type: "string",
		});
	}
	return fields;
};

// The details pane adds what only a viewer with access should see.
const detailCustomFields = (
	evidence: LoadedEvidence,
	organizationName: string | null,
): CustomField[] => {
	const fields = cardCustomFields(evidence);
	const stats = parseEvidenceStats(evidence.sourceMetadata);
	if (organizationName !== null) {
		fields.push({
			key: "organisation",
			label: "Organisation",
			value: organizationName,
			type: "string",
		});
	}
	if (evidence.tags.length > 0) {
		fields.push({
			key: "tags",
			label: "Tags",
			value: evidence.tags.map(tagName).join(", "),
			type: "string",
		});
	}
	if (stats.actionCount !== null) {
		fields.push({
			key: "actions",
			label: "Actions",
			value: String(stats.actionCount),
			type: "string",
		});
	}
	if (stats.requestCount !== null) {
		fields.push({
			key: "requests",
			label: "Network requests",
			value: String(stats.requestCount),
			type: "string",
		});
	}
	return fields;
};

const evidenceFields = async (
	deps: SlackUnfurlDeps,
	evidence: LoadedEvidence,
): Promise<Record<string, unknown>> => {
	const creator = await resolveEvidenceCreatorProfile(
		deps.db,
		deps.runtime,
		evidence.createdBy,
	);
	const fields: Record<string, unknown> = {
		date_created: { value: unixSeconds(evidence.createdAt) },
		date_updated: { value: unixSeconds(evidence.updatedAt) },
	};
	if (creator) {
		fields.created_by = {
			type: "slack#/types/user",
			user: { text: creator.displayName },
		};
	}
	if (evidence.thumbnailMimeType) {
		fields.preview = {
			type: "slack#/types/image",
			alt_text: `Screenshot of ${evidence.title}`,
			image_url: thumbnailUrl(deps, evidence.id),
		};
	}
	return fields;
};

const evidenceEntityPayload = async (
	deps: SlackUnfurlDeps,
	evidence: LoadedEvidence,
	url: string,
	customFields: CustomField[],
	fullSizePreview: FullSizePreview,
) => ({
	attributes: {
		title: { text: evidence.title },
		display_type: "Evidence",
		product_name: "Jittle Lamp",
		metadata_last_modified: unixSeconds(evidence.updatedAt),
		full_size_preview: fullSizePreview,
	},
	fields: await evidenceFields(deps, evidence),
	custom_fields: customFields,
	actions: {
		primary_actions: [
			{
				text: "Open in Jittle Lamp",
				action_id: OPEN_EVIDENCE_ACTION_ID,
				url,
			},
		],
	},
});

const cardEntity = async (
	deps: SlackUnfurlDeps,
	evidence: LoadedEvidence,
	sharedUrl: string,
) => ({
	app_unfurl_url: sharedUrl,
	url: sharedUrl,
	external_ref: { id: evidence.id, type: "evidence" },
	entity_type: WORK_OBJECT_TYPE,
	entity_payload: await evidenceEntityPayload(
		deps,
		evidence,
		sharedUrl,
		cardCustomFields(evidence),
		CARD_PLAYER,
	),
});

const organizationName = async (
	db: BackendDb,
	orgId: string,
): Promise<string | null> => {
	const organization = await db.query.organizations.findFirst({
		where: eq(organizations.id, orgId),
		columns: { name: true },
	});
	return organization?.name ?? null;
};

// The player for the viewer who opened the pane, when their role can play recordings.
const viewerPlayer = async (
	deps: SlackUnfurlDeps,
	evidence: LoadedEvidence,
	viewer: Omit<SlackEmbedToken, "evidenceId">,
): Promise<FullSizePreview> => {
	const canPlay = await createEvidencePolicy().canPlayEvidence(deps.db, {
		organizationId: evidence.orgId,
		teamId: evidence.teamId,
		userId: viewer.userId,
	});
	// Their role can view the evidence but not open its recording.
	if (!canPlay) return NO_PLAYER;
	const token = await signSlackEmbedToken(deps.appSecret, {
		...viewer,
		evidenceId: evidence.id,
	});
	return {
		...CARD_PLAYER,
		preview_url: `${deps.webOrigin}${EMBED_PATH}?token=${encodeURIComponent(token)}`,
	};
};

const detailEntity = async (
	deps: SlackUnfurlDeps,
	evidence: LoadedEvidence,
	entityUrl: string,
	viewer: Omit<SlackEmbedToken, "evidenceId">,
) => ({
	url: entityUrl,
	external_ref: { id: evidence.id, type: "evidence" },
	entity_type: WORK_OBJECT_TYPE,
	entity_payload: await evidenceEntityPayload(
		deps,
		evidence,
		entityUrl,
		detailCustomFields(
			evidence,
			await organizationName(deps.db, evidence.orgId),
		),
		await viewerPlayer(deps, evidence, viewer),
	),
});

const connectUrl = async (
	deps: SlackUnfurlDeps,
	state: SlackConnectState,
): Promise<string> => {
	const token = await signSlackConnectState(deps.appSecret, state);
	return `${deps.webOrigin}/integrations/slack/connect?state=${encodeURIComponent(token)}`;
};

// Cards for the links the Jittle Lamp user can view; others stay plain links.
const cardEntitiesForUser = async (
	deps: SlackUnfurlDeps,
	userId: string,
	urls: string[],
) => {
	const entities = [];
	for (const url of urls) {
		const link = parseEvidenceLink(url, deps.webOrigin);
		// Slack sends every link on our unfurl domain; only evidence pages get a card.
		if (!link) continue;
		const result = await findEvidenceForViewer(deps.db, userId, link);
		// The sharer cannot see it, so nobody in the channel gets its details.
		if (result.status !== "found") continue;
		entities.push(await cardEntity(deps, result.evidence, url));
	}
	return entities;
};

export const unfurlSharedLinks = async (
	deps: SlackUnfurlDeps,
	envelope: SlackEventEnvelope,
): Promise<void> => {
	const event = linkSharedEventSchema.parse(envelope.event);
	const botToken = await findSlackBotToken(deps, envelope.team_id);
	// The workspace removed the app.
	if (!botToken) return;
	const userId = await findLinkedUserId(deps.db, envelope.team_id, event.user);
	const isComposer = event.source === "composer";
	const urls = event.links
		.map(linkUrl)
		.filter((url) => isEvidenceUrl(url, deps.webOrigin));

	// Other pages on our domain (the library, test cases) stay plain links.
	if (urls.length === 0) return;

	// A sharer who has not connected is asked once, when the message is posted; the composer
	// preview stays a plain link so the prompt does not appear twice.
	if (!userId && isComposer) return;

	// Not connected yet: Slack shows the sharer a private prompt instead of a card.
	if (!userId) {
		const pendingUnfurl: SlackPendingUnfurl = {
			channel: event.channel,
			ts: event.message_ts,
			urls: urls.slice(0, MAX_PENDING_URLS),
		};
		await deps.slackApi.call("chat.unfurl", botToken, {
			channel: event.channel,
			ts: event.message_ts,
			unfurls: {},
			user_auth_required: true,
			user_auth_url: await connectUrl(deps, {
				teamId: envelope.team_id,
				slackUserId: event.user,
				pendingUnfurl,
			}),
			user_auth_message:
				"Connect your Jittle Lamp account to show a preview of this evidence. Only people who can open it in Jittle Lamp see its details.",
		});
		return;
	}

	const entities = await cardEntitiesForUser(deps, userId, urls);
	// None of the links is evidence the sharer can view.
	if (entities.length === 0) return;
	const target = composerOrMessageTarget(event);
	await deps.slackApi.call("chat.unfurl", botToken, {
		...target,
		metadata: { entities },
	});
};

type LinkSharedEvent = z.infer<typeof linkSharedEventSchema>;

const linkUrl = (link: LinkSharedEvent["links"][number]) => link.url;

const isEvidenceUrl = (url: string, webOrigin: string) =>
	parseEvidenceLink(url, webOrigin) !== null;

// Composer previews are addressed by unfurl id; posted messages by channel and timestamp.
const composerOrMessageTarget = (
	event: LinkSharedEvent,
): Record<string, string> => {
	if (event.source === "composer" && event.unfurl_id) {
		return { unfurl_id: event.unfurl_id, source: "composer" };
	}
	return { channel: event.channel, ts: event.message_ts };
};

// After the sharer connected from the prompt: post the card on the message that asked.
export const unfurlAfterConnect = async (
	deps: SlackUnfurlDeps,
	input: { state: SlackConnectState; userId: string },
): Promise<void> => {
	const pending = input.state.pendingUnfurl;
	// Connected from a details pane; there is no message to unfurl.
	if (!pending) return;
	const botToken = await findSlackBotToken(deps, input.state.teamId);
	// The workspace removed the app meanwhile.
	if (!botToken) return;
	const entities = await cardEntitiesForUser(deps, input.userId, pending.urls);
	// The newly connected account cannot view it either.
	if (entities.length === 0) return;
	await deps.slackApi.call("chat.unfurl", botToken, {
		channel: pending.channel,
		ts: pending.ts,
		metadata: { entities },
	});
};

const presentDetailsError = (
	deps: SlackUnfurlDeps,
	botToken: string,
	triggerId: string,
	status: "not_found" | "restricted",
) =>
	deps.slackApi.call("entity.presentDetails", botToken, {
		trigger_id: triggerId,
		error: { status },
	});

// The details pane, checked against the Slack user who opened it.
export const presentEvidenceDetails = async (
	deps: SlackUnfurlDeps,
	envelope: SlackEventEnvelope,
): Promise<void> => {
	const event = entityDetailsEventSchema.parse(envelope.event);
	const botToken = await findSlackBotToken(deps, envelope.team_id);
	// The workspace removed the app.
	if (!botToken) return;
	const userId = await findLinkedUserId(deps.db, envelope.team_id, event.user);

	// This viewer has not connected: the pane asks them to.
	if (!userId) {
		await deps.slackApi.call("entity.presentDetails", botToken, {
			trigger_id: event.trigger_id,
			user_auth_required: true,
			user_auth_url: await connectUrl(deps, {
				teamId: envelope.team_id,
				slackUserId: event.user,
				pendingUnfurl: null,
			}),
		});
		return;
	}

	const link = parseEvidenceLink(event.entity_url, deps.webOrigin);
	// Only evidence links carry our Work Objects.
	if (!link) {
		await presentDetailsError(deps, botToken, event.trigger_id, "not_found");
		return;
	}
	const result = await findEvidenceForViewer(deps.db, userId, link);
	// Deleted evidence, or an expired or revoked share link.
	if (result.status === "not_found") {
		await presentDetailsError(deps, botToken, event.trigger_id, "not_found");
		return;
	}
	// The viewer's Jittle Lamp account cannot view this evidence.
	if (result.status === "restricted") {
		await presentDetailsError(deps, botToken, event.trigger_id, "restricted");
		return;
	}
	await deps.slackApi.call("entity.presentDetails", botToken, {
		trigger_id: event.trigger_id,
		metadata: await detailEntity(deps, result.evidence, event.entity_url, {
			teamId: envelope.team_id,
			slackUserId: event.user,
			userId,
		}),
	});
};
