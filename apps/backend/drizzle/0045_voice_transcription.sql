CREATE TABLE `organization_voice_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`auto_transcribe` integer DEFAULT true NOT NULL,
	`provider` text DEFAULT 'openai' NOT NULL,
	`model` text DEFAULT 'auto' NOT NULL,
	`language_mode` text DEFAULT 'en-vi' NOT NULL,
	`max_auto_duration_seconds` integer DEFAULT 300 NOT NULL,
	`daily_budget_usd` real DEFAULT 1,
	`monthly_budget_usd` real DEFAULT 10,
	`daily_max_jobs` integer DEFAULT 50,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "organization_voice_settings_provider_check" CHECK("organization_voice_settings"."provider" in ('openai')),
	CONSTRAINT "organization_voice_settings_language_mode_check" CHECK("organization_voice_settings"."language_mode" in ('auto', 'en-vi', 'en', 'vi'))
);
--> statement-breakpoint
CREATE TABLE `voice_transcription_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`evidence_id` text NOT NULL,
	`voice_artifact_id` text,
	`archive_artifact_id` text,
	`trigger` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`provider` text,
	`requested_model` text NOT NULL,
	`resolved_model` text,
	`account_id` text,
	`audio_duration_ms` integer DEFAULT 0 NOT NULL,
	`billed_duration_ms` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`line_count` integer,
	`error_code` text,
	`error_message` text,
	`requested_by` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evidence_id`) REFERENCES `evidences`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `organization_model_accounts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "voice_transcription_jobs_trigger_check" CHECK("voice_transcription_jobs"."trigger" in ('auto', 'manual')),
	CONSTRAINT "voice_transcription_jobs_status_check" CHECK("voice_transcription_jobs"."status" in ('queued', 'running', 'succeeded', 'failed', 'skipped'))
);
--> statement-breakpoint
CREATE INDEX `voice_transcription_jobs_org_created_idx` ON `voice_transcription_jobs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `voice_transcription_jobs_evidence_created_idx` ON `voice_transcription_jobs` (`evidence_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `voice_transcription_jobs_account_finished_idx` ON `voice_transcription_jobs` (`account_id`,`finished_at`);--> statement-breakpoint
CREATE INDEX `voice_transcription_jobs_org_finished_idx` ON `voice_transcription_jobs` (`org_id`,`finished_at`);