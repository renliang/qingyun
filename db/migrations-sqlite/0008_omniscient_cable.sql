CREATE TABLE `xz_daily` (
	`date` text PRIMARY KEY NOT NULL,
	`indices_json` text NOT NULL,
	`top3` text NOT NULL,
	`script` text DEFAULT '' NOT NULL,
	`degraded` integer DEFAULT false NOT NULL,
	`video_path` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
DROP INDEX `idx_mp_publishes_date_platform`;--> statement-breakpoint
ALTER TABLE `mp_publishes` ADD `content` text DEFAULT 'daily' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_mp_publishes_date_platform_content` ON `mp_publishes` (`date`,`platform`,`content`);