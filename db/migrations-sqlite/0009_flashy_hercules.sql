CREATE TABLE `xz_react_daily` (
	`date` text PRIMARY KEY NOT NULL,
	`topic` text NOT NULL,
	`script` text DEFAULT '' NOT NULL,
	`degraded` integer DEFAULT false NOT NULL,
	`video_path` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
