import { createClerkClient, verifyToken } from "@clerk/backend";
import { Elysia, status } from "elysia";
import type { Logger } from "pino";
import { clerkAuthorizedPartiesForRequest } from "../config/preview-origins";

import type { RuntimeConfig } from "../config/runtime";
import {
	apiErrorSchema,
	createApiError,
	createDbUnavailableError,
} from "../http/api-error";
import { resolveActiveOrganizationForClerkUser } from "../services/active-organization";
import {
	readAiBearerToken,
	verifyAiUserAccess,
} from "../services/ai-user-access";
import {
	type ClerkUserProfile,
	readVerifiedEmail,
	resolveClerkUserProfile,
} from "../services/clerk-user-profile";
import { verifyDesktopAuthSessionToken } from "../services/desktop-auth";
import {
	hasPendingEmailInvitation,
	registerEmailInvitedClerkUser,
} from "../services/organization-management";
import {
	type BackendDb,
	ensureUserAndPersonalOrganization,
	findLocalUserIdByClerkUserId,
} from "../services/user-provisioning";
import type { CorePlugin } from "./core";

export type SessionTokenType = "clerk" | "desktop" | "extension" | "ai";

type ClerkSessionClaims = Record<string, unknown> & {
	scope?: string;
	roles?: unknown;
	org_id?: unknown;
};

type ClerkAuthObject = {
	userId: string | null;
	orgId?: string | null | undefined;
	sessionClaims?: ClerkSessionClaims | undefined;
};

export type AuthContext = {
	userId: string;
	localUserId: string | null;
	orgId: string | null;
	activeOrgId: string | null;
	roles: string[];
	scopes: string[];
	tokenType: SessionTokenType;
	// Set for AI access tokens: the token's own id (per-token run throttle, design.md §10.3).
	aiTokenId?: string;
};

/**
 * Clerk sessions have full session privileges. Device and AI tokens carry
 * narrower scopes; AI tokens also pass an explicit route allowlist.
 */
export const sessionHasScope = (auth: AuthContext, scope: string): boolean =>
	auth.tokenType === "clerk" || auth.scopes.includes(scope);

export const requireSessionScope = (
	auth: AuthContext,
	scope: string,
	requestId: string,
	set: { status?: number | string },
): ReturnType<typeof createApiError> | null => {
	if (sessionHasScope(auth, scope)) {
		return null;
	}

	set.status = 403;
	return createApiError(
		requestId,
		"AUTH_INSUFFICIENT_SCOPE",
		`This session is not permitted to perform this action (requires '${scope}')`,
		403,
	);
};

const isDevelopmentRuntime = (runtime: RuntimeConfig) =>
	runtime.nodeEnv === "local" || runtime.nodeEnv === "development";

const readSessionToken = (request: Request) => {
	const authHeader = request.headers.get("authorization");
	if (authHeader?.startsWith("Bearer ")) {
		return authHeader.slice("Bearer ".length).trim();
	}

	const cookieHeader = request.headers.get("cookie");
	return cookieHeader
		?.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith("__session="))
		?.slice("__session=".length);
};

const parseScopes = (claims: ClerkSessionClaims | undefined) =>
	(typeof claims?.scope === "string" ? claims.scope : "")
		.split(" ")
		.map((scope) => scope.trim())
		.filter(Boolean);

const parseRoles = (claims: ClerkSessionClaims | undefined) =>
	Array.isArray(claims?.roles)
		? claims.roles.filter((role): role is string => typeof role === "string")
		: [];

const toAuthContext = (
	auth: ClerkAuthObject,
	tokenType: SessionTokenType,
	localUserId: string | null = null,
	activeOrgId: string | null = null,
): AuthContext => {
	if (!auth.userId) {
		throw new Error("Authenticated Clerk request did not include a userId");
	}

	return {
		userId: auth.userId,
		localUserId,
		orgId:
			typeof auth.orgId === "string"
				? auth.orgId
				: typeof auth.sessionClaims?.org_id === "string"
					? auth.sessionClaims.org_id
					: null,
		activeOrgId,
		roles: parseRoles(auth.sessionClaims),
		scopes: parseScopes(auth.sessionClaims),
		tokenType,
	};
};

const createAuthOnlyRequest = (request: Request) => {
	const headers = new Headers(request.headers);
	headers.delete("content-length");
	headers.delete("content-type");

	return new Request(request.url, {
		method: request.method,
		headers,
	});
};

// Clerk clients are reusable; cache one per (publishableKey, secretKey) pair so
// each authenticated request does not allocate a fresh client.
const clerkClientCache = new Map<
	string,
	ReturnType<typeof createClerkClient>
>();

const getClerkClient = (publishableKey: string, secretKey?: string) => {
	const cacheKey = `${publishableKey}::${secretKey ?? ""}`;
	const existing = clerkClientCache.get(cacheKey);
	if (existing) {
		return existing;
	}

	const client = createClerkClient(
		secretKey ? { publishableKey, secretKey } : { publishableKey },
	);
	clerkClientCache.set(cacheKey, client);
	return client;
};

const authenticateWithRequestState = async (
	request: Request,
	runtime: RuntimeConfig,
) => {
	if (!runtime.clerkPublishableKey) {
		return null;
	}

	const secretKey =
		runtime.clerkSecretKey ??
		(isDevelopmentRuntime(runtime) && runtime.clerkJwtKey
			? "sk_test_local_placeholder"
			: undefined);

	const clerkClient = getClerkClient(runtime.clerkPublishableKey, secretKey);
	const authenticateOptions: {
		audience?: string | string[];
		authorizedParties?: string[];
		jwtKey?: string;
	} = {};
	if (runtime.clerkJwtKey && !runtime.clerkSecretKey) {
		authenticateOptions.jwtKey = runtime.clerkJwtKey;
	}
	const authorizedParties = clerkAuthorizedPartiesForRequest(runtime, request);
	if (authorizedParties) {
		authenticateOptions.authorizedParties = authorizedParties;
	}
	if (runtime.clerkAudience) {
		authenticateOptions.audience = runtime.clerkAudience;
	}

	const requestState = await clerkClient.authenticateRequest(
		createAuthOnlyRequest(request),
		authenticateOptions,
	);
	const auth = requestState.toAuth() as ClerkAuthObject | null;

	return auth?.userId
		? toAuthContext(
				{
					userId: auth.userId,
					orgId: auth.orgId,
					sessionClaims: auth.sessionClaims,
				},
				"clerk",
			)
		: null;
};

const authenticateWithVerifyToken = async (
	request: Request,
	runtime: RuntimeConfig,
) => {
	const token = readSessionToken(request);

	if (!token) {
		return null;
	}

	const verifyOptions: {
		audience?: string | string[];
		authorizedParties?: string[];
		jwtKey?: string;
		secretKey?: string;
	} = {};
	if (runtime.clerkSecretKey) {
		verifyOptions.secretKey = runtime.clerkSecretKey;
	}
	if (runtime.clerkJwtKey && !runtime.clerkSecretKey) {
		verifyOptions.jwtKey = runtime.clerkJwtKey;
	}
	const authorizedParties = clerkAuthorizedPartiesForRequest(runtime, request);
	if (authorizedParties) {
		verifyOptions.authorizedParties = authorizedParties;
	}
	if (runtime.clerkAudience) {
		verifyOptions.audience = runtime.clerkAudience;
	}

	const claims = (await verifyToken(
		decodeURIComponent(token),
		verifyOptions,
	)) as ClerkSessionClaims;

	return toAuthContext(
		{
			userId: typeof claims.sub === "string" ? claims.sub : null,
			orgId: typeof claims.org_id === "string" ? claims.org_id : null,
			sessionClaims: claims,
		},
		"clerk",
	);
};

const authenticateWithDesktopSessionToken = async (
	request: Request,
	runtime: RuntimeConfig,
	db: BackendDb | null,
) => {
	const token = readSessionToken(request);
	if (!token) {
		return null;
	}

	const claims = await verifyDesktopAuthSessionToken(
		runtime,
		decodeURIComponent(token),
		db,
	);
	if (!claims) {
		return null;
	}

	return toAuthContext(
		{
			userId: claims.clerkUserId,
			sessionClaims: { scope: claims.scope },
		},
		claims.client,
	);
};

const authenticateRequest = async (
	request: Request,
	runtime: RuntimeConfig,
	db: BackendDb | null,
) => {
	try {
		const desktopAuth = await authenticateWithDesktopSessionToken(
			request,
			runtime,
			db,
		);
		if (desktopAuth) {
			return desktopAuth;
		}
	} catch {
		// Not a desktop session token; continue with Clerk verification.
	}

	if (
		runtime.clerkPublishableKey &&
		(runtime.clerkSecretKey || !runtime.clerkJwtKey)
	) {
		return authenticateWithRequestState(request, runtime);
	}

	return authenticateWithVerifyToken(request, runtime);
};

type RequestAuthResult =
	| { ok: true; authContext: AuthContext }
	| {
			ok: false;
			status: 401 | 403 | 500 | 503;
			body: ReturnType<typeof createApiError>;
	  };

const fail = (
	code: 401 | 403 | 500 | 503,
	body: ReturnType<typeof createApiError>,
): RequestAuthResult => ({ ok: false, status: code, body });

type AuthRequestInput = {
	db: BackendDb | null;
	request: Request;
	requestId: string;
	requestLogger: Logger;
	runtime: RuntimeConfig;
};

const createUnauthenticatedError = (requestId: string) =>
	createApiError(
		requestId,
		"AUTH_UNAUTHENTICATED",
		"Authentication required",
		401,
	);

// Verifies the Clerk or device session on the request; says nothing about the local account.
const authenticateSession = async ({
	db,
	request,
	requestId,
	requestLogger,
	runtime,
}: AuthRequestInput): Promise<RequestAuthResult> => {
	if (!runtime.clerkSecretKey && !runtime.clerkJwtKey && !runtime.secret) {
		return fail(
			500,
			createApiError(
				requestId,
				"AUTH_MISCONFIGURED",
				"Backend auth configuration is missing",
				500,
			),
		);
	}

	let authContext: AuthContext | null;
	try {
		authContext = await authenticateRequest(request, runtime, db);
	} catch (error) {
		requestLogger.warn({ err: error }, "failed to authenticate request");
		return fail(
			401,
			createApiError(
				requestId,
				"AUTH_INVALID_TOKEN",
				"Invalid or expired auth token",
				401,
			),
		);
	}

	if (!authContext) {
		return fail(401, createUnauthenticatedError(requestId));
	}
	return { ok: true, authContext };
};

// Looks the Clerk profile up at most once per request, and only when something needs it.
const createClerkProfileLoader = (
	runtime: RuntimeConfig,
	clerkUserId: string,
	requestLogger: Logger,
) => {
	let pending: Promise<ClerkUserProfile | null> | null = null;
	const load = (): Promise<ClerkUserProfile | null> =>
		resolveClerkUserProfile(runtime, clerkUserId).catch((error) => {
			requestLogger.warn(
				{ err: error, clerkUserId },
				"failed to resolve Clerk user profile during provisioning",
			);
			return null;
		});
	return () => {
		pending ??= load();
		return pending;
	};
};

// The body of the `auth` macro, reusable by routes that also accept other bearer tokens
// (automation API tokens on test-case routes).
export const resolveRequestAuthContext = async (
	input: AuthRequestInput,
): Promise<RequestAuthResult> => {
	const { db, request, requestId, requestLogger, runtime } = input;
	if (!readSessionToken(request)) {
		return fail(401, createUnauthenticatedError(requestId));
	}

	if (readAiBearerToken(request)) {
		if (!db) {
			return fail(503, createDbUnavailableError(requestId));
		}
		const access = await verifyAiUserAccess(db, request);
		if (!access.ok) {
			return fail(
				access.status,
				createApiError(requestId, access.code, access.message, access.status),
			);
		}
		return { ok: true, authContext: access.authContext };
	}

	const session = await authenticateSession(input);
	if (!session.ok) {
		return session;
	}
	const { authContext } = session;

	try {
		if (!db) {
			return { ok: true, authContext };
		}

		const loadClerkProfile = createClerkProfileLoader(
			runtime,
			authContext.userId,
			requestLogger,
		);
		const localUserId = await findLocalUserIdByClerkUserId(
			db,
			authContext.userId,
		);
		const rawPayload = {
			userId: authContext.userId,
			orgId: authContext.orgId,
			roles: authContext.roles,
			scopes: authContext.scopes,
		};
		// Registration is invite-only. A new account registers here only when its verified
		// email has a pending invitation, and joins the inviting organisations straight away;
		// join links register it through POST /orgs/invitations/accept.
		if (!localUserId) {
			const profile = await loadClerkProfile();
			const verifiedEmail = readVerifiedEmail(profile);
			const invited = await hasPendingEmailInvitation(db, verifiedEmail);
			// Nobody invited this verified email address.
			if (!invited || !profile || !verifiedEmail) {
				return fail(
					403,
					createApiError(
						requestId,
						"AUTH_INVITE_REQUIRED",
						"Jittle Lamp is invite-only. Ask an organisation owner for an invitation.",
						403,
					),
				);
			}
			await registerEmailInvitedClerkUser(db, {
				clerkUserId: authContext.userId,
				verifiedEmail,
				userProfile: profile,
				rawPayload,
			});
		}

		const provisioned = await ensureUserAndPersonalOrganization(db, {
			clerkUserId: authContext.userId,
			source: "auth-middleware",
			// Resolved lazily: only a brand-new user triggers the Clerk
			// profile lookup, so existing users avoid a per-request Clerk
			// API round-trip.
			userProfile: loadClerkProfile,
			rawPayload,
		});
		const activeOrganization = await resolveActiveOrganizationForClerkUser(
			db,
			authContext.userId,
		);

		return {
			ok: true,
			authContext: {
				...authContext,
				localUserId: provisioned.userId,
				activeOrgId:
					activeOrganization?.organizationId ?? provisioned.organizationId,
			},
		};
	} catch (error) {
		requestLogger.error(
			{ err: error },
			"failed to provision authenticated Clerk user",
		);

		return fail(
			500,
			createApiError(
				requestId,
				"AUTH_PROVISIONING_FAILED",
				"Failed to provision local user workspace",
				500,
			),
		);
	}
};

/**
 * The body of the `signedIn` macro: a verified Clerk or device session whose local account may
 * not exist yet. `localUserId` is null for someone who has not registered; only the invitation
 * routes use it, so an invited person can register by accepting.
 */
const resolveSignedInAuthContext = async (
	input: AuthRequestInput,
): Promise<RequestAuthResult> => {
	if (!readSessionToken(input.request)) {
		return fail(401, createUnauthenticatedError(input.requestId));
	}
	// AI tokens act for an account that already exists; the invitation routes do not take them.
	if (readAiBearerToken(input.request)) {
		return fail(401, createUnauthenticatedError(input.requestId));
	}
	const session = await authenticateSession(input);
	if (!session.ok) {
		return session;
	}
	if (!input.db) {
		return fail(503, createDbUnavailableError(input.requestId));
	}
	const localUserId = await findLocalUserIdByClerkUserId(
		input.db,
		session.authContext.userId,
	);
	return { ok: true, authContext: { ...session.authContext, localUserId } };
};

export const createClerkAuthPlugin = (core: CorePlugin) =>
	new Elysia({ name: "clerk-auth" }).use(core).macro({
		auth: {
			detail: {
				security: [{ clerkSession: [] }],
			},
			response: {
				401: apiErrorSchema,
				403: apiErrorSchema,
				500: apiErrorSchema,
				503: apiErrorSchema,
			},
			async derive({ db, request, requestId, requestLogger, runtime }) {
				const result = await resolveRequestAuthContext({
					db,
					request,
					requestId,
					requestLogger,
					runtime,
				});
				if (!result.ok) {
					return status(result.status, result.body);
				}
				return { authContext: result.authContext };
			},
		},
		signedIn: {
			detail: {
				security: [{ clerkSession: [] }],
			},
			response: {
				401: apiErrorSchema,
				403: apiErrorSchema,
				500: apiErrorSchema,
				503: apiErrorSchema,
			},
			async derive({ db, request, requestId, requestLogger, runtime }) {
				const result = await resolveSignedInAuthContext({
					db,
					request,
					requestId,
					requestLogger,
					runtime,
				});
				if (!result.ok) {
					return status(result.status, result.body);
				}
				return { authContext: result.authContext };
			},
		},
	});

export type ClerkAuthPlugin = ReturnType<typeof createClerkAuthPlugin>;
