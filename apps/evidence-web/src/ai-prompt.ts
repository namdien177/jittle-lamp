import { apiOrigin } from "./env";

const aiAccessTokenSecretStoragePrefix = "jittle-lamp.ai-access-token-secret.";
const aiAccessTokenSecretMemoryCache = new Map<string, string>();

type AiAccessTokenCacheSummary = {
	id: string;
	createdAt: number;
	expiresAt: number | null;
	revokedAt: number | null;
};

type AiDebugTokenSummary = AiAccessTokenCacheSummary & {
	scopes: readonly string[];
};

function isActiveAiAccessToken(
	token: AiAccessTokenCacheSummary,
	now = Date.now(),
): boolean {
	return token.revokedAt === null && (token.expiresAt === null || token.expiresAt > now);
}

function isActivePermanentAiDebugToken(
	token: AiDebugTokenSummary,
	now: number,
): boolean {
	return token.expiresAt === null &&
		isActiveAiAccessToken(token, now) &&
		token.scopes.length === 1 &&
		token.scopes[0] === "evidence:debug";
}

export function cacheAiAccessTokenSecret(tokenId: string, token: string): void {
	aiAccessTokenSecretMemoryCache.set(tokenId, token);
	try {
		window.localStorage.setItem(
			`${aiAccessTokenSecretStoragePrefix}${tokenId}`,
			token,
		);
	} catch {
		// Clipboard prompt copy can still work for the current one-time token.
	}
}

export function readCachedAiAccessTokenSecret(tokenId: string): string | null {
	const memoryToken = aiAccessTokenSecretMemoryCache.get(tokenId);
	if (memoryToken?.startsWith("jl_ai_")) return memoryToken;
	try {
		const token = window.localStorage.getItem(
			`${aiAccessTokenSecretStoragePrefix}${tokenId}`,
		);
		return token?.startsWith("jl_ai_") ? token : null;
	} catch {
		return null;
	}
}

export function clearCachedAiAccessTokenSecret(tokenId: string): void {
	aiAccessTokenSecretMemoryCache.delete(tokenId);
	try {
		window.localStorage.removeItem(`${aiAccessTokenSecretStoragePrefix}${tokenId}`);
	} catch {
		// Nothing to clear when browser storage is unavailable.
	}
}

export function clearCachedInactiveAiAccessTokenSecrets(
	tokens: AiAccessTokenCacheSummary[],
	now = Date.now(),
): void {
	for (const token of tokens) {
		if (!isActiveAiAccessToken(token, now)) {
			clearCachedAiAccessTokenSecret(token.id);
		}
	}
}

export function readCachedActivePermanentAiAccessTokenSecret(
	tokens: AiDebugTokenSummary[],
	now = Date.now(),
): string | null {
	const activePermanentTokens = tokens
		.filter((token) => isActivePermanentAiDebugToken(token, now))
		.sort((left, right) => right.createdAt - left.createdAt);

	for (const token of activePermanentTokens) {
		const cachedSecret = readCachedAiAccessTokenSecret(token.id);
		if (cachedSecret) return cachedSecret;
	}

	return null;
}

export function readVisibleActivePermanentAiDebugTokenSecret(
	tokens: (AiDebugTokenSummary & { token: string | null })[],
	now = Date.now(),
): string | null {
	return tokens
		.filter((token) => token.token !== null && isActivePermanentAiDebugToken(token, now))
		.sort((left, right) => right.createdAt - left.createdAt)[0]?.token ?? null;
}

// An agent has no page to resolve "/api" against, which is what a hosted build calls the API.
function agentApiOrigin(): string {
	if (!apiOrigin.startsWith("/")) return apiOrigin;
	return `${window.location.origin}${apiOrigin}`;
}

// The guide says how to read, mark and record evidence. Prompts only hand over the token and the
// evidence, so they stay right when the guide changes.
export function buildAiEvidencePrompt(token: string): string {
	return `Read ${agentApiOrigin()}/llms.txt before you work with Jittle Lamp evidence, and follow it.

Send this header with every request:
Authorization: Bearer ${token}

When I give you an evidence link or id, investigate it. Tell me what the recording confirms, with times, and separately what is only a guess.`;
}

export function buildTargetEvidenceLlmPrompt(input: {
	token: string;
	evidenceId: string;
	evidenceUrl: string;
	orgId?: string | null;
	title?: string | null;
}): string {
	const query = input.orgId
		? `?${new URLSearchParams({ orgId: input.orgId }).toString()}`
		: "";
	const debugEndpoint = `${agentApiOrigin()}/ai/evidences/${encodeURIComponent(input.evidenceId)}/debug${query}`;
	const title = input.title?.trim();

	return `Read ${agentApiOrigin()}/llms.txt and follow it to investigate this Jittle Lamp evidence now.

${title ? `Title: ${title}\n` : ""}Link: ${input.evidenceUrl}
Evidence id: ${input.evidenceId}
Start with: GET ${debugEndpoint}

Send this header with every request:
Authorization: Bearer ${input.token}

Tell me what the recording confirms, with times, and separately what is only a guess.`;
}
