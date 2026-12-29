-- Model Sets are rows in `models` with kind 'set', so they share Items, tags,
-- photos, the Trash and re-linking with Models. Columns are added in place:
-- rebuilding `items` would cascade-delete its tags and photos.
ALTER TABLE `items` ADD `cover_model_id` integer REFERENCES models(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `models` ADD `kind` text DEFAULT 'model' NOT NULL;--> statement-breakpoint
-- At most one chosen Cover, now counting cover_model_id too.
DROP TRIGGER items_one_cover_insert;--> statement-breakpoint
DROP TRIGGER items_one_cover_update;--> statement-breakpoint
CREATE TRIGGER items_one_cover_insert BEFORE INSERT ON items
WHEN (NEW.cover_photo_id IS NOT NULL) + (NEW.cover_file_id IS NOT NULL) + (NEW.cover_image IS NOT NULL) + (NEW.cover_model_id IS NOT NULL) > 1
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: items_one_cover'); END;--> statement-breakpoint
CREATE TRIGGER items_one_cover_update BEFORE UPDATE OF cover_photo_id, cover_file_id, cover_image, cover_model_id ON items
WHEN (NEW.cover_photo_id IS NOT NULL) + (NEW.cover_file_id IS NOT NULL) + (NEW.cover_image IS NOT NULL) + (NEW.cover_model_id IS NOT NULL) > 1
BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: items_one_cover'); END;
