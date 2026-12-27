-- Hand-edited after drizzle-kit generate: carries existing tags and photos
-- over from files to Items, and keeps ON DELETE SET NULL on files.model_id.
CREATE TABLE `models` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path` text NOT NULL,
	`missing_since` integer,
	`relink_path` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `models_path_unique` ON `models` (`path`);--> statement-breakpoint
CREATE TABLE `items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`model_id` integer,
	`file_id` integer,
	FOREIGN KEY (`model_id`) REFERENCES `models`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "items_one_target" CHECK(("items"."model_id" IS NULL) <> ("items"."file_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `items_model_id_unique` ON `items` (`model_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `items_file_id_unique` ON `items` (`file_id`);--> statement-breakpoint
CREATE TABLE `item_tags` (
	`item_id` integer NOT NULL,
	`tag_id` integer NOT NULL,
	PRIMARY KEY(`item_id`, `tag_id`),
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `files` ADD `model_id` integer REFERENCES models(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `files_model_idx` ON `files` (`model_id`);--> statement-breakpoint
-- No Models exist yet, so every existing file is a Standalone STL with its own Item.
INSERT INTO `items` (`file_id`) SELECT `id` FROM `files`;--> statement-breakpoint
INSERT INTO `item_tags` (`item_id`, `tag_id`)
	SELECT `items`.`id`, `file_tags`.`tag_id` FROM `file_tags` JOIN `items` ON `items`.`file_id` = `file_tags`.`file_id`;--> statement-breakpoint
DROP TABLE `file_tags`;--> statement-breakpoint
CREATE TABLE `__new_photos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`stored_name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_photos` (`id`, `item_id`, `stored_name`, `created_at`)
	SELECT `photos`.`id`, `items`.`id`, `photos`.`stored_name`, `photos`.`created_at` FROM `photos` JOIN `items` ON `items`.`file_id` = `photos`.`file_id`;--> statement-breakpoint
DROP TABLE `photos`;--> statement-breakpoint
ALTER TABLE `__new_photos` RENAME TO `photos`;
