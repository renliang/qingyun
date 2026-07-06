CREATE TABLE `mp_articles` (
	`date` text PRIMARY KEY NOT NULL,
	`content_html` text NOT NULL,
	`ai_text` text NOT NULL,
	`degraded` integer DEFAULT false NOT NULL,
	`card_image_path` text NOT NULL,
	`xhs_text` text DEFAULT '' NOT NULL,
	`xhs_image_path` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
