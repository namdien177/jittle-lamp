import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod/v4";

// Signatures for the Slack unfurl app: Slack's request signature, the signed `state` values
// of the install and connect flows, and the signed thumbnail URLs Slack fetches.

const ISSUER = "jittle-lamp-api";
const INSTALL_AUDIENCE = "jittle-lamp-slack-install";
const CONNECT_AUDIENCE = "jittle-lamp-slack-connect";
const IDENTITY_AUDIENCE = "jittle-lamp-slack-identity";
const EMBED_AUDIENCE = "jittle-lamp-slack-embed";
const INSTALL_STATE_TTL_SECONDS = 10 * 60;
const CONNECT_STATE_TTL_SECONDS = 15 * 60;
const IDENTITY_STATE_TTL_SECONDS = 10 * 60;
// Slack asks embed links to live 10 minutes at most; the player is opened right after.
const EMBED_TOKEN_TTL_SECONDS = 10 * 60;
// Slack signs a timestamp; older requests are replays.
const SLACK_REQUEST_MAX_AGE_SECONDS = 5 * 60;
export const SLACK_THUMBNAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const secretKey = (appSecret: string) => new TextEncoder().encode(appSecret);

const constantTimeEqual = (a: string, b: string) =>
	timingSafeEqual(
		createHash("sha256").update(a, "utf8").digest(),
		createHash("sha256").update(b, "utf8").digest(),
	);

// https://api.slack.com/authentication/verifying-requests-from-slack (v0 HMAC-SHA256).
export const isValidSlackSignature = (input: {
	signingSecret: string;
	headers: Headers;
	raw: Uint8Array;
	nowMs: number;
}): boolean => {
	const timestamp = input.headers.get("x-slack-request-timestamp");
	const signature = input.headers.get("x-slack-signature");
	// Unsigned requests are not from Slack.
	if (!timestamp || !signature) return false;
	const seconds = Number.parseInt(timestamp, 10);
	// A malformed timestamp cannot be checked for age.
	if (!Number.isFinite(seconds)) return false;
	const ageSeconds = Math.abs(input.nowMs / 1000 - seconds);
	// Outside the window it is a replay of an old request.
	if (ageSeconds > SLACK_REQUEST_MAX_AGE_SECONDS) return false;
	const base = Buffer.concat([
		Buffer.from(`v0:${timestamp}:`, "utf8"),
		Buffer.from(input.raw),
	]);
	const expected = `v0=${createHmac("sha256", input.signingSecret).update(base).digest("hex")}`;
	return constantTimeEqual(expected, signature);
};

const installStateSchema = z.object({
	orgId: z.string().min(1),
	userId: z.string().min(1),
});
export type SlackInstallState = z.infer<typeof installStateSchema>;

export const signSlackInstallState = (
	appSecret: string,
	state: SlackInstallState,
): Promise<string> =>
	new SignJWT(state)
		.setProtectedHeader({ alg: "HS256" })
		.setIssuer(ISSUER)
		.setAudience(INSTALL_AUDIENCE)
		.setIssuedAt()
		.setExpirationTime(`${INSTALL_STATE_TTL_SECONDS}s`)
		.sign(secretKey(appSecret));

export const verifySlackInstallState = async (
	appSecret: string,
	token: string,
): Promise<SlackInstallState | null> => {
	try {
		const { payload } = await jwtVerify(token, secretKey(appSecret), {
			issuer: ISSUER,
			audience: INSTALL_AUDIENCE,
		});
		const parsed = installStateSchema.safeParse(payload);
		return parsed.success ? parsed.data : null;
	} catch {
		// Expired, tampered or not ours.
		return null;
	}
};

// The message whose link prompted the connect request, so it can be unfurled once the
// sharer has connected. Absent when a viewer connects from the details pane.
const pendingUnfurlSchema = z.object({
	channel: z.string().min(1),
	ts: z.string().min(1),
	urls: z.array(z.string().min(1)).min(1).max(5),
});
export type SlackPendingUnfurl = z.infer<typeof pendingUnfurlSchema>;

const connectStateSchema = z.object({
	teamId: z.string().min(1),
	slackUserId: z.string().min(1),
	pendingUnfurl: pendingUnfurlSchema.nullable(),
});
export type SlackConnectState = z.infer<typeof connectStateSchema>;

export const signSlackConnectState = (
	appSecret: string,
	state: SlackConnectState,
): Promise<string> =>
	new SignJWT(state)
		.setProtectedHeader({ alg: "HS256" })
		.setIssuer(ISSUER)
		.setAudience(CONNECT_AUDIENCE)
		.setIssuedAt()
		.setExpirationTime(`${CONNECT_STATE_TTL_SECONDS}s`)
		.sign(secretKey(appSecret));

export const verifySlackConnectState = async (
	appSecret: string,
	token: string,
): Promise<SlackConnectState | null> => {
	try {
		const { payload } = await jwtVerify(token, secretKey(appSecret), {
			issuer: ISSUER,
			audience: CONNECT_AUDIENCE,
		});
		const parsed = connectStateSchema.safeParse(payload);
		return parsed.success ? parsed.data : null;
	} catch {
		// Expired, tampered or not ours.
		return null;
	}
};

// The connect request plus the Jittle Lamp user who confirmed it, carried through Sign in with
// Slack. The link is saved only when Slack proves the signed-in Slack account is the one the
// prompt was sent to, so a forwarded connect link cannot link someone else's Slack account.
const identityStateSchema = connectStateSchema.extend({
	userId: z.string().min(1),
});
export type SlackIdentityState = z.infer<typeof identityStateSchema>;

export const signSlackIdentityState = (
	appSecret: string,
	state: SlackIdentityState,
): Promise<string> =>
	new SignJWT(state)
		.setProtectedHeader({ alg: "HS256" })
		.setIssuer(ISSUER)
		.setAudience(IDENTITY_AUDIENCE)
		.setIssuedAt()
		.setExpirationTime(`${IDENTITY_STATE_TTL_SECONDS}s`)
		.sign(secretKey(appSecret));

export const verifySlackIdentityState = async (
	appSecret: string,
	token: string,
): Promise<SlackIdentityState | null> => {
	try {
		const { payload } = await jwtVerify(token, secretKey(appSecret), {
			issuer: ISSUER,
			audience: IDENTITY_AUDIENCE,
		});
		const parsed = identityStateSchema.safeParse(payload);
		return parsed.success ? parsed.data : null;
	} catch {
		// Expired, tampered or not ours.
		return null;
	}
};

const thumbnailSignature = (
	appSecret: string,
	evidenceId: string,
	expiresAt: number,
) =>
	createHmac("sha256", appSecret)
		.update(`slack-thumbnail:${evidenceId}:${expiresAt}`, "utf8")
		.digest("base64url");

export const signSlackThumbnail = (
	appSecret: string,
	evidenceId: string,
	expiresAt: number,
): string => thumbnailSignature(appSecret, evidenceId, expiresAt);

export const isValidSlackThumbnailSignature = (input: {
	appSecret: string;
	evidenceId: string;
	expiresAt: number;
	signature: string;
	nowMs: number;
}): boolean => {
	// An expired link no longer serves the image.
	if (input.expiresAt <= input.nowMs) return false;
	const expected = thumbnailSignature(
		input.appSecret,
		input.evidenceId,
		input.expiresAt,
	);
	return constantTimeEqual(expected, input.signature);
};

// The player in a Slack details pane. Slack loads it in a sandboxed frame without cookies, so the
// link carries who opened the pane; the playback endpoint checks that viewer's access again.
const embedTokenSchema = z.object({
	evidenceId: z.string().min(1),
	teamId: z.string().min(1),
	slackUserId: z.string().min(1),
	userId: z.string().min(1),
});
export type SlackEmbedToken = z.infer<typeof embedTokenSchema>;

export const signSlackEmbedToken = (
	appSecret: string,
	token: SlackEmbedToken,
): Promise<string> =>
	new SignJWT(token)
		.setProtectedHeader({ alg: "HS256" })
		.setIssuer(ISSUER)
		.setAudience(EMBED_AUDIENCE)
		.setIssuedAt()
		.setExpirationTime(`${EMBED_TOKEN_TTL_SECONDS}s`)
		.sign(secretKey(appSecret));

export const verifySlackEmbedToken = async (
	appSecret: string,
	token: string,
): Promise<SlackEmbedToken | null> => {
	try {
		const { payload } = await jwtVerify(token, secretKey(appSecret), {
			issuer: ISSUER,
			audience: EMBED_AUDIENCE,
		});
		const parsed = embedTokenSchema.safeParse(payload);
		return parsed.success ? parsed.data : null;
	} catch {
		// Expired, tampered or signed for another purpose.
		return null;
	}
};
