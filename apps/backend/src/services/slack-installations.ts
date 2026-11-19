import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod/v4";

import { slackInstallations } from "../db/schema";
import type { SlackApi } from "./slack-api";
import type { TestSecrets } from "./test-config";
import { SLACK_INSTALLATION_KIND } from "./test-config";
import type { BackendDb } from "./user-provisioning";

// Workspaces that added the Slack unfurl app, with their bot tokens encrypted under the
// installing organisation's data key.

export const SLACK_BOT_SCOPES = ["links:read", "links:write", "users:read"];

const oauthAccessSchema = z.object({
	access_token: z.string().min(1),
	scope: z.string(),
	bot_user_id: z.string().min(1).optional(),
	team: z.object({ id: z.string().min(1), name: z.string().optional() }),
	enterprise: z
		.object({ id: z.string().min(1) })
		.nullable()
		.optional(),
});

export type SlackInstallationSummary = {
	id: string;
	teamId: string;
	teamName: string | null;
	installedBy: string;
	createdAt: number;
	updatedAt: number;
};

export const saveSlackInstallation = async (
	deps: { db: BackendDb; secrets: TestSecrets },
	input: { orgId: string; userId: string; oauthResponse: unknown },
): Promise<SlackInstallationSummary> => {
	const access = oauthAccessSchema.parse(input.oauthResponse);
	const sealed = await deps.secrets.encrypt(
		input.orgId,
		{ kind: SLACK_INSTALLATION_KIND, id: access.team.id },
		{ botToken: access.access_token },
	);
	const values = {
		teamId: access.team.id,
		teamName: access.team.name ?? null,
		enterpriseId: access.enterprise?.id ?? null,
		orgId: input.orgId,
		installedBy: input.userId,
		botUserId: access.bot_user_id ?? null,
		scopes: access.scope,
		botTokenEnc: sealed.enc,
		updatedAt: Date.now(),
		revokedAt: null,
	};
	const [row] = await deps.db
		.insert(slackInstallations)
		.values(values)
		.onConflictDoUpdate({ target: slackInstallations.teamId, set: values })
		.returning();
	if (!row) throw new Error("Slack installation was not saved");
	return toSlackInstallationSummary(row);
};

const toSlackInstallationSummary = (
	row: typeof slackInstallations.$inferSelect,
): SlackInstallationSummary => ({
	id: row.id,
	teamId: row.teamId,
	teamName: row.teamName,
	installedBy: row.installedBy,
	createdAt: row.createdAt,
	updatedAt: row.updatedAt,
});

export const listSlackInstallations = async (
	db: BackendDb,
	orgId: string,
): Promise<SlackInstallationSummary[]> => {
	const rows = await db.query.slackInstallations.findMany({
		where: and(
			eq(slackInstallations.orgId, orgId),
			isNull(slackInstallations.revokedAt),
		),
		orderBy: desc(slackInstallations.createdAt),
	});
	return rows.map(toSlackInstallationSummary);
};

// The workspace's bot token, or null when the app is not installed there (or was removed).
export const findSlackBotToken = async (
	deps: { db: BackendDb; secrets: TestSecrets },
	teamId: string,
): Promise<string | null> => {
	const row = await deps.db.query.slackInstallations.findFirst({
		where: and(
			eq(slackInstallations.teamId, teamId),
			isNull(slackInstallations.revokedAt),
		),
		columns: { orgId: true, teamId: true, botTokenEnc: true },
	});
	// Not installed, or uninstalled: nothing can be posted to this workspace.
	if (!row) return null;
	const secret = await deps.secrets.decryptSlackBotToken(row, row.botTokenEnc);
	return secret.botToken ?? null;
};

// Slack told us the app was uninstalled or its tokens revoked.
export const markSlackInstallationRevoked = async (
	db: BackendDb,
	teamId: string,
): Promise<void> => {
	await db
		.update(slackInstallations)
		.set({ revokedAt: Date.now(), updatedAt: Date.now() })
		.where(
			and(
				eq(slackInstallations.teamId, teamId),
				isNull(slackInstallations.revokedAt),
			),
		);
};

// An organisation member removes the app from a workspace their organisation installed.
export const removeSlackInstallation = async (
	deps: { db: BackendDb; secrets: TestSecrets; slackApi: SlackApi },
	input: { orgId: string; installationId: string },
): Promise<SlackInstallationSummary | null> => {
	const row = await deps.db.query.slackInstallations.findFirst({
		where: and(
			eq(slackInstallations.id, input.installationId),
			eq(slackInstallations.orgId, input.orgId),
			isNull(slackInstallations.revokedAt),
		),
	});
	// Another organisation's install, or already removed.
	if (!row) return null;
	const secret = await deps.secrets.decryptSlackBotToken(row, row.botTokenEnc);
	// Every saved installation seals a bot token; a row without one is corrupt.
	if (!secret.botToken) {
		throw new Error(`Slack installation ${row.id} has no bot token`);
	}
	await deps.slackApi.call("auth.revoke", secret.botToken, {});
	// Only the token just revoked: a reinstall meanwhile (possibly by another organisation)
	// saved a new token that must keep working.
	await deps.db
		.update(slackInstallations)
		.set({ revokedAt: Date.now(), updatedAt: Date.now() })
		.where(
			and(
				eq(slackInstallations.id, row.id),
				eq(slackInstallations.botTokenEnc, row.botTokenEnc),
				isNull(slackInstallations.revokedAt),
			),
		);
	return toSlackInstallationSummary(row);
};
