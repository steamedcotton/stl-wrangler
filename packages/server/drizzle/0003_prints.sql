-- Hand-edited: drizzle-kit drops ON DELETE from ADD COLUMN ... REFERENCES.
-- Columns are added rather than rebuilding `items`: a rebuild would
-- cascade-delete item_tags and photos (PRAGMA foreign_keys can't be turned
-- off inside the migration's transaction).
ALTER TABLE `items` ADD `cover_photo_id` integer REFERENCES photos(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `items` ADD `cover_file_id` integer REFERENCES files(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `items` ADD `cover_image` text;--> statement-breakpoint
ALTER TABLE `photos` ADD `preview_name` text;--> statement-breakpoint
ALTER TABLE `photos` ADD `original_name` text;--> statement-breakpoint
-- At most one Cover per Item. (A CHECK can't be added without a rebuild.)
CREATE TRIGGER items_one_cover_insert BEFORE INSERT ON items
WHEN (NEW.cover_photo_id IS NOT NULL) + (NEW.cover_file_id IS NOT NULL) + (NEW.cover_image IS NOT NULL) > 1
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: items_one_cover'); END;--> statement-breakpoint
CREATE TRIGGER items_one_cover_update BEFORE UPDATE OF cover_photo_id, cover_file_id, cover_image ON items
WHEN (NEW.cover_photo_id IS NOT NULL) + (NEW.cover_file_id IS NOT NULL) + (NEW.cover_image IS NOT NULL) > 1
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: items_one_cover'); END;
