-- Hand-edited: drizzle-kit drops ON DELETE from ADD COLUMN ... REFERENCES.
CREATE TABLE `trash` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`original_path` text NOT NULL,
	`stored_name` text NOT NULL,
	`trashed_at` integer NOT NULL,
	`model_id` integer,
	`part_path` text,
	FOREIGN KEY (`model_id`) REFERENCES `models`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trash_stored_name_unique` ON `trash` (`stored_name`);--> statement-breakpoint
ALTER TABLE `files` ADD `trash_id` integer REFERENCES trash(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `models` ADD `trash_id` integer REFERENCES trash(id) ON DELETE CASCADE;