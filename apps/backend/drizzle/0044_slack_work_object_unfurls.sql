CREATE TABLE `slack_installations` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`team_name` text,
	`enterprise_id` text,
	`org_id` text NOT NULL,
	`installed_by` text NOT NULL,
	`bot_user_id` text,
	`scopes` text NOT NULL,
	`bot_token_enc` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`installed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `slack_installations_team_unique` ON `slack_installations` (`team_id`);--> statement-breakpoint
CREATE INDEX `slack_installations_org_idx` ON `slack_installations` (`org_id`);--> statement-breakpoint
CREATE TABLE `slack_user_links` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`slack_user_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `slack_user_links_team_user_unique` ON `slack_user_links` (`team_id`,`slack_user_id`);--> statement-breakpoint
CREATE INDEX `slack_user_links_user_idx` ON `slack_user_links` (`user_id`);