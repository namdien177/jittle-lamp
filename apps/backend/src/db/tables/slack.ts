import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { createUuidV7 } from "../uuid";
import { organizations } from "./organizations";
import { users } from "./users";

// The Slack app that unfurls evidence links (routes/slack.ts). One row per Slack workspace
// that added the app; installing again from any organisation replaces the row.
export const slackInstallations = sqliteTable(
	"slack_installations",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => createUuidV7()),
		teamId: text("team_id").notNull(),
		teamName: text("team_name"),
		enterpriseId: text("enterprise_id"),
		// The organisation whose data key encrypts the bot token, and whose member installed it.
		orgId: text("org_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		installedBy: text("installed_by")
			.notNull()
			.references(() => users.id, { onDelete: "restrict" }),
		botUserId: text("bot_user_id"),
		scopes: text("scopes").notNull(),
		// Envelope from services/test-config.ts, subject kind "slack_installation", id = team_id.
		botTokenEnc: text("bot_token_enc").notNull(),
		createdAt: integer("created_at")
			.notNull()
			.$defaultFn(() => Date.now()),
		updatedAt: integer("updated_at")
			.notNull()
			.$defaultFn(() => Date.now()),
		// Set when Slack reports app_uninstalled or tokens_revoked.
		revokedAt: integer("revoked_at"),
	},
	(table) => [
		uniqueIndex("slack_installations_team_unique").on(table.teamId),
		index("slack_installations_org_idx").on(table.orgId),
	],
);

// A Slack user who connected their Jittle Lamp account. Every card, details pane and player
// shown to that Slack user is checked against this Jittle Lamp user's own access.
export const slackUserLinks = sqliteTable(
	"slack_user_links",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => createUuidV7()),
		teamId: text("team_id").notNull(),
		slackUserId: text("slack_user_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		createdAt: integer("created_at")
			.notNull()
			.$defaultFn(() => Date.now()),
		updatedAt: integer("updated_at")
			.notNull()
			.$defaultFn(() => Date.now()),
	},
	(table) => [
		uniqueIndex("slack_user_links_team_user_unique").on(
			table.teamId,
			table.slackUserId,
		),
		index("slack_user_links_user_idx").on(table.userId),
	],
);
