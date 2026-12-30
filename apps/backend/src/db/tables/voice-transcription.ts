import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	real,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";

import { createUuidV7 } from "../uuid";
import { evidences } from "./evidences";
import { organizations } from "./organizations";
import { organizationModelAccounts } from "./test-config";
import { users } from "./users";

// Per-organisation settings for server-side BYOK voice transcription (OpenAI first,
// reactive model selection, auto-triggered only on voice recordings strictly under 5 min).
export const organizationVoiceSettings = sqliteTable(
	"organization_voice_settings",
	{
		orgId: text("org_id")
			.primaryKey()
			.references(() => organizations.id, { onDelete: "cascade" }),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
		autoTranscribe: integer("auto_transcribe", { mode: "boolean" })
			.notNull()
			.default(true),
		provider: text("provider").notNull().default("openai"),
		// "auto" selects reactively from live OpenAI transcription models; otherwise "openai/<model>".
		model: text("model").notNull().default("auto"),
		languageMode: text("language_mode").notNull().default("en-vi"),
		// Max recording duration eligible for auto-transcription (seconds, <= 300 = 5 min).
		maxAutoDurationSeconds: integer("max_auto_duration_seconds")
			.notNull()
			.default(300),
		dailyBudgetUsd: real("daily_budget_usd").default(1),
		monthlyBudgetUsd: real("monthly_budget_usd").default(10),
		dailyMaxJobs: integer("daily_max_jobs").default(50),
		updatedBy: text("updated_by").references(() => users.id, {
			onDelete: "set null",
		}),
		updatedAt: integer("updated_at")
			.notNull()
			.$defaultFn(() => Date.now()),
	},
	(table) => [
		check(
			"organization_voice_settings_provider_check",
			sql`${table.provider} in ('openai')`,
		),
		check(
			"organization_voice_settings_language_mode_check",
			sql`${table.languageMode} in ('auto', 'en-vi', 'en', 'vi')`,
		),
	],
);

// Durable audit + status + spend ledger for server-side voice transcription jobs.
export const voiceTranscriptionJobs = sqliteTable(
	"voice_transcription_jobs",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => createUuidV7()),
		orgId: text("org_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		evidenceId: text("evidence_id")
			.notNull()
			.references(() => evidences.id, { onDelete: "cascade" }),
		voiceArtifactId: text("voice_artifact_id"),
		archiveArtifactId: text("archive_artifact_id"),
		trigger: text("trigger", { enum: ["auto", "manual"] }).notNull(),
		status: text("status", {
			enum: ["queued", "running", "succeeded", "failed", "skipped"],
		})
			.notNull()
			.default("queued"),
		provider: text("provider"),
		requestedModel: text("requested_model").notNull(),
		resolvedModel: text("resolved_model"),
		accountId: text("account_id").references(
			() => organizationModelAccounts.id,
			{ onDelete: "set null" },
		),
		audioDurationMs: integer("audio_duration_ms").notNull().default(0),
		billedDurationMs: integer("billed_duration_ms").notNull().default(0),
		costUsd: real("cost_usd").notNull().default(0),
		lineCount: integer("line_count"),
		errorCode: text("error_code"),
		errorMessage: text("error_message"),
		requestedBy: text("requested_by").references(() => users.id, {
			onDelete: "set null",
		}),
		startedAt: integer("started_at"),
		finishedAt: integer("finished_at"),
		createdAt: integer("created_at")
			.notNull()
			.$defaultFn(() => Date.now()),
		updatedAt: integer("updated_at")
			.notNull()
			.$defaultFn(() => Date.now()),
	},
	(table) => [
		index("voice_transcription_jobs_org_created_idx").on(
			table.orgId,
			table.createdAt,
		),
		index("voice_transcription_jobs_evidence_created_idx").on(
			table.evidenceId,
			table.createdAt,
		),
		index("voice_transcription_jobs_account_finished_idx").on(
			table.accountId,
			table.finishedAt,
		),
		index("voice_transcription_jobs_org_finished_idx").on(
			table.orgId,
			table.finishedAt,
		),
		check(
			"voice_transcription_jobs_trigger_check",
			sql`${table.trigger} in ('auto', 'manual')`,
		),
		check(
			"voice_transcription_jobs_status_check",
			sql`${table.status} in ('queued', 'running', 'succeeded', 'failed', 'skipped')`,
		),
	],
);
