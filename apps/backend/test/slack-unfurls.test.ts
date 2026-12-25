import { beforeAll, describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { voiceArtifactMimeType } from "@jittle-lamp/shared";
import { and, eq } from "drizzle-orm";

import {
	evidenceArtifacts,
	evidences,
	evidenceTagAssignments,
	organizationEvidenceTags,
	organizationRoles,
	organizations,
	shareLinks,
	slackInstallations,
	slackUserLinks,
} from "../src/db/schema";
import { hashShareToken } from "../src/services/share-links";
import {
	createTestCaseFixture,
	type Member,
	type TestCaseFixture,
} from "./test-case-fixtures";

const WEB = "https://jl-web.example.test";
const API = "https://jl-api.example.test";
const SIGNING_SECRET = "slack-signing-secret-for-tests";
const TEAM_ID = "T0TEAM";
const BOT_TOKEN = "xoxb-test-bot-token";
// A 1x1 transparent PNG.
const PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

type SlackCall = { method: string; body: Record<string, unknown> };

type FullSizePreview = {
	is_supported: boolean;
	mime_type: string;
	preview_url?: string;
};

type WorkObject = {
	app_unfurl_url?: string;
	url: string;
	external_ref: { id: string; type?: string };
	entity_payload: {
		attributes: {
			title: { text: string };
			full_size_preview: FullSizePreview;
		};
		fields: { preview?: { image_url: string } };
		custom_fields: Array<{ key: string; value: string }>;
	};
};

// The Work Objects a chat.unfurl call posted.
const unfurledEntities = (call: SlackCall | undefined): WorkObject[] => {
	const metadata = call?.body.metadata as
		| { entities: WorkObject[] }
		| undefined;
	return metadata?.entities ?? [];
};

// The Work Object an entity.presentDetails call showed.
const presentedEntity = (call: SlackCall | undefined): WorkObject | undefined =>
	call?.body.metadata as WorkObject | undefined;

const CODE_EXCHANGE_METHODS = new Set([
	"oauth.v2.access",
	"openid.connect.token",
]);

// The code exchanges are form-encoded; the token methods send JSON.
const readSlackRequestBody = (
	method: string,
	text: string,
): Record<string, unknown> => {
	if (CODE_EXCHANGE_METHODS.has(method)) {
		return Object.fromEntries(new URLSearchParams(text));
	}
	return JSON.parse(text) as Record<string, unknown>;
};

// Stands in for slack.com/api: records each call and answers like Slack.
const createFakeSlack = () => {
	const calls: SlackCall[] = [];
	// The Slack account the next Sign in with Slack signs in as.
	const signedIn = { userId: "UQA", teamId: TEAM_ID };
	const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const method = new URL(String(input)).pathname.replace("/api/", "");
		const body = readSlackRequestBody(method, String(init?.body));
		calls.push({ method, body });
		if (method === "oauth.v2.access") {
			return Response.json({
				ok: true,
				access_token: BOT_TOKEN,
				scope: "links:read,links:write,users:read",
				bot_user_id: "UBOT",
				team: { id: TEAM_ID, name: "Acme QA" },
				enterprise: null,
			});
		}
		if (method === "openid.connect.token") {
			return Response.json({ ok: true, access_token: "xoxp-user-token" });
		}
		if (method === "openid.connect.userInfo") {
			return Response.json({
				ok: true,
				"https://slack.com/user_id": signedIn.userId,
				"https://slack.com/team_id": signedIn.teamId,
			});
		}
		if (method === "users.info") {
			return Response.json({
				ok: true,
				user: {
					id: body.user,
					name: "huyen",
					profile: { display_name: "Thanh Huyen" },
				},
			});
		}
		return Response.json({ ok: true });
	}) as typeof fetch;
	const callsTo = (method: string) =>
		calls.filter((call) => call.method === method);
	return { calls, callsTo, fetchImpl, signedIn };
};

// Slack events run after the 200, so the test waits for the Slack call they make.
const waitForCalls = async (
	slack: ReturnType<typeof createFakeSlack>,
	method: string,
	count: number,
) => {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		if (slack.callsTo(method).length >= count) return;
		await Bun.sleep(10);
	}
	throw new Error(`Expected ${count} ${method} call(s)`);
};

const signSlackBody = (
	raw: string,
	timestamp = Math.floor(Date.now() / 1000),
) => ({
	"x-slack-request-timestamp": String(timestamp),
	"x-slack-signature": `v0=${createHmac("sha256", SIGNING_SECRET).update(`v0:${timestamp}:${raw}`).digest("hex")}`,
	"content-type": "application/json",
});

describe("Slack evidence previews", () => {
	const slack = createFakeSlack();
	let fixture: TestCaseFixture;
	let evidenceId: string;
	let outsider: Member;
	let outsiderOrgId: string;

	const postEvent = (payload: unknown, headers?: Record<string, string>) => {
		const raw = JSON.stringify(payload);
		return fixture.call("/integrations/slack/events", {
			method: "POST",
			raw,
			headers: headers ?? signSlackBody(raw),
		});
	};

	const linkShared = (
		user: string,
		url: string,
		source = "conversations_history",
	) => ({
		type: "event_callback",
		team_id: TEAM_ID,
		event: {
			type: "link_shared",
			channel: "C0QA",
			user,
			message_ts: "1795082100.408719",
			unfurl_id: "C0QA.1795082100.408719.abc",
			source,
			links: [{ domain: "jl-web.example.test", url }],
		},
	});

	const detailsRequested = (user: string, url: string) => ({
		type: "event_callback",
		team_id: TEAM_ID,
		event: {
			type: "entity_details_requested",
			user,
			trigger_id: `trigger-${crypto.randomUUID()}`,
			entity_url: url,
			app_unfurl_url: url,
			external_ref: { id: "ignored" },
		},
	});

	const connectStateFrom = (call: SlackCall | undefined) => {
		const url = new URL(String(call?.body.user_auth_url));
		expect(url.origin + url.pathname).toBe(`${WEB}/integrations/slack/connect`);
		return url.searchParams.get("state") ?? "";
	};

	const installState = async (member: Member) => {
		const authorize = await fixture.call<{ url: string }>(
			"/integrations/slack/installations/authorize",
			{ method: "POST", token: member.token },
		);
		return new URL(authorize.body.url).searchParams.get("state") ?? "";
	};

	// Slack sends the browser back to the settings page, which posts the code.
	const install = async () =>
		fixture.call("/integrations/slack/installations", {
			token: fixture.admin.token,
			body: { code: "install-code", state: await installState(fixture.admin) },
		});

	// The connect page: confirm, sign in with Slack, post the code back.
	const connect = async (member: Member, connectState: string) => {
		const started = await fixture.call<{ url: string }>(
			"/integrations/slack/connect",
			{ token: member.token, body: { state: connectState } },
		);
		const identityState =
			new URL(started.body.url).searchParams.get("state") ?? "";
		return fixture.call("/integrations/slack/connect/complete", {
			token: member.token,
			body: { code: "signin-code", state: identityState },
		});
	};

	beforeAll(async () => {
		fixture = await createTestCaseFixture({
			env: {
				WEB_APP_ORIGIN: WEB,
				JITTLE_LAMP_API_ORIGIN: API,
				SLACK_CLIENT_ID: "client-id",
				SLACK_CLIENT_SECRET: "client-secret",
				SLACK_SIGNING_SECRET: SIGNING_SECRET,
			},
			dependencies: {
				fetch: slack.fetchImpl,
				artifactStorage: {
					mode: "s3",
					putObject: async () => {},
					getObject: async () => new Uint8Array(),
					deleteObject: async () => {},
					createReadUrl: async ({ key }) => ({
						url: `https://storage.test/${key}`,
						expiresAt: Date.now() + 900_000,
						ttlSeconds: 900,
					}),
				},
			},
		});
		const [evidence] = await fixture.db
			.insert(evidences)
			.values({
				orgId: fixture.orgId,
				createdBy: fixture.qa.userId,
				title: "Checkout keeps the coupon",
				sourceType: "browser",
				sourceMetadata: JSON.stringify({
					durationMs: 83_000,
					actionCount: 12,
					requestCount: 40,
				}),
				thumbnailBase64: PNG_BASE64,
				thumbnailMimeType: "image/png",
			})
			.returning();
		if (!evidence) throw new Error("Expected evidence");
		evidenceId = evidence.id;
		const [tag] = await fixture.db
			.insert(organizationEvidenceTags)
			.values({ orgId: fixture.orgId, name: "Bug", color: "#ef4444" })
			.returning();
		if (!tag) throw new Error("Expected tag");
		await fixture.db
			.insert(evidenceTagAssignments)
			.values({ evidenceId, tagId: tag.id });
		const [otherOrg] = await fixture.db
			.insert(organizations)
			.values({ name: "Other team", isPersonal: false })
			.returning();
		if (!otherOrg) throw new Error("Expected organisation");
		outsiderOrgId = otherOrg.id;
		outsider = await fixture.member("admin", otherOrg.id);
	});

	it("installs into a workspace only for members who manage test configuration", async () => {
		const denied = await fixture.call(
			"/integrations/slack/installations/authorize",
			{
				method: "POST",
				token: fixture.developer.token,
			},
		);
		expect(denied.status).toBe(403);

		const authorize = await fixture.call<{ url: string }>(
			"/integrations/slack/installations/authorize",
			{ method: "POST", token: fixture.admin.token },
		);
		const url = new URL(authorize.body.url);
		expect(url.origin + url.pathname).toBe(
			"https://slack.com/oauth/v2/authorize",
		);
		expect(url.searchParams.get("client_id")).toBe("client-id");
		expect(url.searchParams.get("redirect_uri")).toBe(
			`${WEB}/test-cases/settings/slack`,
		);

		const forged = await fixture.call("/integrations/slack/installations", {
			token: fixture.admin.token,
			body: { code: "install-code", state: "forged" },
		});
		expect(forged.status).toBe(400);
		// An install link started by one admin and finished by another is refused.
		const otherAdmin = await fixture.member("admin");
		const forwarded = await fixture.call("/integrations/slack/installations", {
			token: otherAdmin.token,
			body: { code: "install-code", state: await installState(fixture.admin) },
		});
		expect(forwarded.status).toBe(400);
		expect(slack.callsTo("oauth.v2.access")).toHaveLength(0);

		const installed = await install();
		expect(installed.status).toBe(200);
		expect(slack.callsTo("oauth.v2.access")[0]?.body.code).toBe("install-code");
		expect(slack.callsTo("oauth.v2.access")[0]?.body.redirect_uri).toBe(
			`${WEB}/test-cases/settings/slack`,
		);

		const row = await fixture.db.query.slackInstallations.findFirst({
			where: eq(slackInstallations.teamId, TEAM_ID),
		});
		expect(row?.orgId).toBe(fixture.orgId);
		expect(row?.botTokenEnc).not.toContain(BOT_TOKEN);

		const listed = await fixture.call<{
			configured: boolean;
			installations: Array<{ teamName: string }>;
		}>("/integrations/slack/installations", { token: fixture.admin.token });
		expect(listed.body.configured).toBe(true);
		expect(listed.body.installations.map((item) => item.teamName)).toEqual([
			"Acme QA",
		]);
	});

	it("keeps the bot token readable after the organisation rotates its data key", async () => {
		const before = await fixture.db.query.slackInstallations.findFirst({
			where: eq(slackInstallations.teamId, TEAM_ID),
		});
		const rotated = await fixture.call("/test-credentials/rotate-key", {
			token: fixture.admin.token,
			body: {},
		});
		expect(rotated.status).toBe(200);
		const after = await fixture.db.query.slackInstallations.findFirst({
			where: eq(slackInstallations.teamId, TEAM_ID),
		});
		expect(after?.botTokenEnc).not.toBe(before?.botTokenEnc);

		const preview = await fixture.call(
			`/integrations/slack/connect?state=forged`,
			{ token: fixture.qa.token },
		);
		expect(preview.status).toBe(400);
		// The details pane decrypts the token to answer Slack.
		const calls = slack.callsTo("entity.presentDetails").length;
		await postEvent(
			detailsRequested("UNOBODY", `${WEB}/evidence/${evidenceId}`),
		);
		await waitForCalls(slack, "entity.presentDetails", calls + 1);
	});

	it("accepts only requests Slack signed recently", async () => {
		const challenge = { type: "url_verification", challenge: "abc123" };
		const verified = await postEvent(challenge);
		expect(verified.status).toBe(200);
		expect(verified.body).toEqual({ challenge: "abc123" });

		const raw = JSON.stringify(challenge);
		const unsigned = await postEvent(challenge, {
			"content-type": "application/json",
		});
		expect(unsigned.status).toBe(401);
		const wrongSecret = await fixture.call("/integrations/slack/events", {
			method: "POST",
			raw,
			headers: {
				...signSlackBody(raw),
				"x-slack-signature": "v0=0000",
			},
		});
		expect(wrongSecret.status).toBe(401);
		const replayed = await postEvent(
			challenge,
			signSlackBody(raw, Math.floor(Date.now() / 1000) - 10 * 60),
		);
		expect(replayed.status).toBe(401);
	});

	it("asks a sharer who has not connected, then posts the card once they connect", async () => {
		const url = `${WEB}/evidence/${evidenceId}`;
		const composer = await postEvent(linkShared("UQA", url, "composer"));
		expect(composer.status).toBe(200);
		await Bun.sleep(50);
		expect(slack.callsTo("chat.unfurl")).toHaveLength(0);

		await postEvent(linkShared("UQA", url));
		await waitForCalls(slack, "chat.unfurl", 1);
		const prompt = slack.callsTo("chat.unfurl")[0];
		expect(prompt?.body.user_auth_required).toBe(true);
		expect(prompt?.body.metadata).toBeUndefined();
		const state = connectStateFrom(prompt);

		const preview = await fixture.call<{
			teamName: string;
			slackUser: { id: string; name: string };
		}>(`/integrations/slack/connect?state=${encodeURIComponent(state)}`, {
			token: fixture.qa.token,
		});
		expect(preview.status).toBe(200);
		expect(preview.body).toEqual({
			teamName: "Acme QA",
			slackUser: { id: "UQA", name: "Thanh Huyen" },
		});

		const tampered = await fixture.call("/integrations/slack/connect", {
			token: fixture.qa.token,
			body: { state: `${state}x` },
		});
		expect(tampered.status).toBe(400);

		// A forwarded link: someone else signs in to Slack, so nothing is linked.
		slack.signedIn.userId = "UOTHER";
		const forwarded = await connect(fixture.developer, state);
		expect(forwarded.status).toBe(403);
		expect(
			await fixture.db.query.slackUserLinks.findFirst({
				where: eq(slackUserLinks.slackUserId, "UQA"),
			}),
		).toBeUndefined();
		slack.signedIn.userId = "UQA";

		// The Sign in with Slack state belongs to the Jittle Lamp user who confirmed it.
		const started = await fixture.call<{ url: string }>(
			"/integrations/slack/connect",
			{ token: fixture.qa.token, body: { state } },
		);
		const signInUrl = new URL(started.body.url);
		expect(signInUrl.origin + signInUrl.pathname).toBe(
			"https://slack.com/openid/connect/authorize",
		);
		expect(signInUrl.searchParams.get("team")).toBe(TEAM_ID);
		const hijacked = await fixture.call(
			"/integrations/slack/connect/complete",
			{
				token: fixture.developer.token,
				body: {
					code: "signin-code",
					state: signInUrl.searchParams.get("state"),
				},
			},
		);
		expect(hijacked.status).toBe(400);

		const connected = await connect(fixture.qa, state);
		expect(connected.status).toBe(200);
		const link = await fixture.db.query.slackUserLinks.findFirst({
			where: eq(slackUserLinks.slackUserId, "UQA"),
		});
		expect(link?.userId).toBe(fixture.qa.userId);

		const card = slack.callsTo("chat.unfurl")[1];
		expect(card?.body.channel).toBe("C0QA");
		expect(card?.body.ts).toBe("1795082100.408719");
		const entity = unfurledEntities(card)[0];
		expect(entity?.app_unfurl_url).toBe(url);
		expect(entity?.external_ref).toEqual({ id: evidenceId, type: "evidence" });
		expect(entity?.entity_payload.attributes.title.text).toBe(
			"Checkout keeps the coupon",
		);
		// The channel card carries only what everyone in the conversation may see.
		expect(
			(entity?.entity_payload.custom_fields ?? []).map(
				(field: { key: string }) => field.key,
			),
		).toEqual(["duration"]);
		expect(entity?.entity_payload.custom_fields[0]?.value).toBe("1m 23s");

		const thumbnailUrl = new URL(
			String(entity?.entity_payload.fields.preview?.image_url),
		);
		expect(thumbnailUrl.origin).toBe(API);
		const thumbnail = await fixture.app.handle(
			new Request(
				`http://localhost${thumbnailUrl.pathname}${thumbnailUrl.search}`,
			),
		);
		expect(thumbnail.status).toBe(200);
		expect(thumbnail.headers.get("content-type")).toBe("image/png");
		expect(Buffer.from(await thumbnail.arrayBuffer()).toString("base64")).toBe(
			PNG_BASE64,
		);

		thumbnailUrl.searchParams.set("signature", "forged");
		const forged = await fixture.app.handle(
			new Request(
				`http://localhost${thumbnailUrl.pathname}${thumbnailUrl.search}`,
			),
		);
		expect(forged.status).toBe(404);
	});

	it("posts a card straight away for a connected sharer, including from the composer", async () => {
		const before = slack.callsTo("chat.unfurl").length;
		await postEvent(
			linkShared("UQA", `${WEB}/evidence/${evidenceId}`, "composer"),
		);
		await waitForCalls(slack, "chat.unfurl", before + 1);
		const card = slack.callsTo("chat.unfurl")[before];
		expect(card?.body.unfurl_id).toBe("C0QA.1795082100.408719.abc");
		expect(card?.body.source).toBe("composer");
		expect(card?.body.user_auth_required).toBeUndefined();
	});

	it("unfurls share links and leaves other pages and other organisations' evidence alone", async () => {
		const rawToken = `share-${crypto.randomUUID()}`;
		await fixture.db.insert(shareLinks).values({
			evidenceId,
			orgId: fixture.orgId,
			tokenHash: await hashShareToken(rawToken),
			expiresAt: 0,
			createdBy: fixture.qa.userId,
		});
		const before = slack.callsTo("chat.unfurl").length;
		await postEvent(linkShared("UQA", `${WEB}/share/${rawToken}`));
		await waitForCalls(slack, "chat.unfurl", before + 1);
		const card = slack.callsTo("chat.unfurl")[before];
		const entities = unfurledEntities(card);
		expect(entities[0]?.external_ref).toEqual({
			id: evidenceId,
			type: "evidence",
		});

		await fixture.db.insert(slackUserLinks).values({
			teamId: TEAM_ID,
			slackUserId: "UOUT",
			userId: outsider.userId,
		});
		await postEvent(linkShared("UOUT", `${WEB}/evidence/${evidenceId}`));
		await postEvent(linkShared("UQA", `${WEB}/test-cases`));
		await postEvent(
			linkShared(
				"UQA",
				`https://elsewhere.example.test/evidence/${evidenceId}`,
			),
		);
		await Bun.sleep(100);
		expect(slack.callsTo("chat.unfurl")).toHaveLength(before + 1);
		expect(outsiderOrgId).not.toBe(fixture.orgId);
	});

	it("leaves a password-protected link plain, so its password is never bypassed", async () => {
		const rawToken = `share-${crypto.randomUUID()}`;
		await fixture.db.insert(shareLinks).values({
			evidenceId,
			orgId: fixture.orgId,
			tokenHash: await hashShareToken(rawToken),
			scopeType: "public",
			passwordHash: await Bun.password.hash("made-up-password"),
			expiresAt: 0,
			createdBy: fixture.qa.userId,
		});
		const cards = slack.callsTo("chat.unfurl").length;
		const panes = slack.callsTo("entity.presentDetails").length;
		const url = `${WEB}/share/${rawToken}`;
		await postEvent(linkShared("UQA", url));
		await postEvent(detailsRequested("UQA", url));
		await waitForCalls(slack, "entity.presentDetails", panes + 1);
		expect(slack.callsTo("entity.presentDetails")[panes]?.body.error).toEqual({
			status: "not_found",
		});
		expect(slack.callsTo("chat.unfurl")).toHaveLength(cards);
	});

	it("builds the details pane for the viewer who opened it", async () => {
		const url = `${WEB}/evidence/${evidenceId}`;
		const base = slack.callsTo("entity.presentDetails").length;
		await postEvent(detailsRequested("UNEW", url));
		await waitForCalls(slack, "entity.presentDetails", base + 1);
		const prompt = slack.callsTo("entity.presentDetails")[base + 0];
		expect(prompt?.body.user_auth_required).toBe(true);
		expect(prompt?.body.metadata).toBeUndefined();
		connectStateFrom(prompt);

		await postEvent(detailsRequested("UOUT", url));
		await waitForCalls(slack, "entity.presentDetails", base + 2);
		expect(
			slack.callsTo("entity.presentDetails")[base + 1]?.body.error,
		).toEqual({
			status: "restricted",
		});

		await postEvent(detailsRequested("UQA", url));
		await waitForCalls(slack, "entity.presentDetails", base + 3);
		const details = slack.callsTo("entity.presentDetails")[base + 2];
		const metadata = presentedEntity(details);
		expect(metadata?.url).toBe(url);
		expect(metadata?.app_unfurl_url).toBeUndefined();
		expect(
			Object.fromEntries(
				(metadata?.entity_payload.custom_fields ?? []).map(
					(field: { key: string; value: string }) => [field.key, field.value],
				),
			),
		).toEqual({
			duration: "1m 23s",
			organisation: "QA Platform",
			tags: "Bug",
			actions: "12",
			requests: "40",
		});

		await fixture.db
			.update(evidences)
			.set({ deletedAt: Date.now() })
			.where(eq(evidences.id, evidenceId));
		await postEvent(detailsRequested("UQA", url));
		await waitForCalls(slack, "entity.presentDetails", base + 4);
		expect(
			slack.callsTo("entity.presentDetails")[base + 3]?.body.error,
		).toEqual({
			status: "not_found",
		});
		await fixture.db
			.update(evidences)
			.set({ deletedAt: null })
			.where(eq(evidences.id, evidenceId));
	});

	it("plays the recording in the details pane only for viewers who can open it", async () => {
		const url = `${WEB}/evidence/${evidenceId}`;
		const artifact = (id: string, kind: "recording" | "network-log") => ({
			id: `${id}-${evidenceId}`,
			evidenceId,
			kind,
			mimeType: kind === "recording" ? "video/mp4" : "application/json",
			uploadStatus: "uploaded" as const,
			s3Key: `private/${id}`,
			bytes: 42,
			checksum: "checksum",
		});
		await fixture.db.insert(evidenceArtifacts).values([
			artifact("mp4", "recording"),
			artifact("archive", "network-log"),
			{
				...artifact("voice", "network-log"),
				kind: "attachment",
				mimeType: voiceArtifactMimeType,
			},
		]);

		// The card only declares the player; nobody gets a player link from the channel.
		const card = unfurledEntities(
			slack.callsTo("chat.unfurl").findLast((call) => call.body.metadata),
		)[0];
		expect(card?.entity_payload.attributes.full_size_preview).toEqual({
			is_supported: true,
			mime_type: "application/vnd.slack-embed",
		});

		const openPane = async (user: string) => {
			const base = slack.callsTo("entity.presentDetails").length;
			await postEvent(detailsRequested(user, url));
			await waitForCalls(slack, "entity.presentDetails", base + 1);
			return presentedEntity(slack.callsTo("entity.presentDetails")[base])
				?.entity_payload.attributes.full_size_preview;
		};
		const play = (token: string) =>
			fixture.call<{ readUrls: Array<{ artifactId: string; url: string }> }>(
				`/integrations/slack/embeds/playback?token=${encodeURIComponent(token)}`,
			);

		const player = await openPane("UQA");
		const playerUrl = new URL(String(player?.preview_url));
		expect(playerUrl.origin + playerUrl.pathname).toBe(`${WEB}/embed/slack`);
		const token = playerUrl.searchParams.get("token") ?? "";
		const played = await play(token);
		expect(played.status).toBe(200);
		expect(played.headers.get("cache-control")).toBe("private, no-store");
		expect(played.body.readUrls.map((readUrl) => readUrl.url)).toEqual([
			"https://storage.test/private/mp4",
			"https://storage.test/private/archive",
			"https://storage.test/private/voice",
		]);
		expect((await play(`${token}x`)).status).toBe(401);

		// A role that can view evidence but not open recordings gets the pane without a player,
		// and a player link issued before the change stops working.
		const qaRole = and(
			eq(organizationRoles.organizationId, fixture.orgId),
			eq(organizationRoles.key, "qa_engineer"),
		);
		const qaPermissions = (
			await fixture.db.query.organizationRoles.findFirst({ where: qaRole })
		)?.permissionsJson;
		await fixture.db
			.update(organizationRoles)
			.set({ permissionsJson: JSON.stringify(["evidence.view"]) })
			.where(qaRole);
		expect(await openPane("UQA")).toEqual({
			is_supported: false,
			mime_type: "application/vnd.slack-embed",
		});
		expect((await play(token)).status).toBe(403);
		await fixture.db
			.update(organizationRoles)
			.set({ permissionsJson: String(qaPermissions) })
			.where(qaRole);
		expect((await play(token)).status).toBe(200);

		// Disconnecting the Slack account ends its player links too.
		await fixture.db
			.delete(slackUserLinks)
			.where(eq(slackUserLinks.slackUserId, "UQA"));
		expect((await play(token)).status).toBe(403);
		await fixture.db.insert(slackUserLinks).values({
			teamId: TEAM_ID,
			slackUserId: "UQA",
			userId: fixture.qa.userId,
		});
	});

	it("stops answering a workspace that removed the app", async () => {
		// A person revoking their Sign in with Slack token does not end the installation.
		await postEvent({
			type: "event_callback",
			team_id: TEAM_ID,
			event: { type: "tokens_revoked", tokens: { oauth: ["UQA"] } },
		});
		await Bun.sleep(50);
		const stillInstalled = await fixture.db.query.slackInstallations.findFirst({
			where: eq(slackInstallations.teamId, TEAM_ID),
		});
		expect(stillInstalled?.revokedAt).toBeNull();

		await postEvent({
			type: "event_callback",
			team_id: TEAM_ID,
			event: { type: "app_uninstalled" },
		});
		for (let attempt = 0; attempt < 100; attempt += 1) {
			const row = await fixture.db.query.slackInstallations.findFirst({
				where: eq(slackInstallations.teamId, TEAM_ID),
			});
			if (row?.revokedAt) break;
			await Bun.sleep(10);
		}
		const before = slack.calls.length;
		await postEvent(linkShared("UQA", `${WEB}/evidence/${evidenceId}`));
		await Bun.sleep(100);
		expect(slack.calls).toHaveLength(before);

		const listed = await fixture.call<{ installations: unknown[] }>(
			"/integrations/slack/installations",
			{ token: fixture.admin.token },
		);
		expect(listed.body.installations).toHaveLength(0);

		const reinstalled = await install();
		expect(reinstalled.status).toBe(200);
		const removed = await fixture.call<{ removed: boolean }>(
			`/integrations/slack/installations/${(await fixture.db.query.slackInstallations.findFirst())?.id}`,
			{ method: "DELETE", token: fixture.admin.token },
		);
		expect(removed.body.removed).toBe(true);
		expect(slack.callsTo("auth.revoke")).toHaveLength(1);
	});
});
