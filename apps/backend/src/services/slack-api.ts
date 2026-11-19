// A small Slack Web API client for the evidence unfurl app (routes/slack.ts). Slack answers
// HTTP 200 with `ok: false` for API errors, so every call checks `ok`.

const SLACK_API_ORIGIN = "https://slack.com/api";

export class SlackApiError extends Error {
	constructor(
		readonly method: string,
		readonly code: string,
	) {
		super(`Slack ${method} failed: ${code}`);
		this.name = "SlackApiError";
	}
}

export type SlackApiResponse = Record<string, unknown> & { ok: boolean };

export type SlackApi = {
	// Token methods: bot (chat.unfurl, entity.presentDetails, users.info, auth.revoke) and the
	// user token from Sign in with Slack (openid.connect.userInfo).
	call: (
		method: string,
		token: string,
		body: Record<string, unknown>,
	) => Promise<SlackApiResponse>;
	// oauth.v2.access (app install) and openid.connect.token (Sign in with Slack) exchange a code;
	// both authenticate with the app's client secret.
	exchangeCode: (
		method: "oauth.v2.access" | "openid.connect.token",
		input: {
			clientId: string;
			clientSecret: string;
			code: string;
			redirectUri: string;
		},
	) => Promise<SlackApiResponse>;
};

const slackErrorCode = (body: SlackApiResponse): string => {
	if (typeof body.error === "string") return body.error;
	return "unknown_error";
};

const readSlackResponse = async (
	method: string,
	response: Response,
): Promise<SlackApiResponse> => {
	// Slack answers 429 with Retry-After when a method's rate limit is hit.
	if (!response.ok) {
		throw new SlackApiError(method, `http_${response.status}`);
	}
	const body = (await response.json()) as SlackApiResponse;
	// Slack names the failure in `error`, e.g. invalid_auth or cannot_find_service.
	if (body.ok !== true) {
		throw new SlackApiError(method, slackErrorCode(body));
	}
	return body;
};

export const createSlackApi = (fetchImpl: typeof fetch = fetch): SlackApi => ({
	call: async (method, token, body) => {
		const response = await fetchImpl(`${SLACK_API_ORIGIN}/${method}`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json; charset=utf-8",
			},
			body: JSON.stringify(body),
		});
		return readSlackResponse(method, response);
	},
	exchangeCode: async (method, input) => {
		const form = new URLSearchParams({
			client_id: input.clientId,
			client_secret: input.clientSecret,
			code: input.code,
			redirect_uri: input.redirectUri,
		});
		const response = await fetchImpl(`${SLACK_API_ORIGIN}/${method}`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: form.toString(),
		});
		return readSlackResponse(method, response);
	},
});
