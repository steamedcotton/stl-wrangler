-- File-name search (custom migration: drizzle doesn't model virtual tables).
--
-- One row per STL and per Model, holding its name (the last path segment).
-- rowid encodes what the row is: files.id * 2 for an STL, models.id * 2 + 1
-- for a Model, so triggers can find a row without scanning.
-- The trigram tokenizer matches any substring ("rag" finds "dragon",
-- "warrior" finds "OrcWarrior"), which suits file names.
CREATE VIRTUAL TABLE `name_index` USING fts5(name, tokenize = 'trigram remove_diacritics 1');
--> statement-breakpoint
-- basename(path): drop everything up to the last '/'.
INSERT INTO `name_index` (rowid, name)
	SELECT id * 2, replace(path, rtrim(path, replace(path, '/', '')), '') FROM `files`;
--> statement-breakpoint
INSERT INTO `name_index` (rowid, name)
	SELECT id * 2 + 1, replace(path, rtrim(path, replace(path, '/', '')), '') FROM `models`;
--> statement-breakpoint
CREATE TRIGGER `files_name_insert` AFTER INSERT ON `files` BEGIN
	INSERT INTO `name_index` (rowid, name) VALUES (new.id * 2, replace(new.path, rtrim(new.path, replace(new.path, '/', '')), ''));
END;
--> statement-breakpoint
CREATE TRIGGER `files_name_update` AFTER UPDATE OF `path` ON `files` BEGIN
	DELETE FROM `name_index` WHERE rowid = old.id * 2;
	INSERT INTO `name_index` (rowid, name) VALUES (new.id * 2, replace(new.path, rtrim(new.path, replace(new.path, '/', '')), ''));
END;
--> statement-breakpoint
CREATE TRIGGER `files_name_delete` AFTER DELETE ON `files` BEGIN
	DELETE FROM `name_index` WHERE rowid = old.id * 2;
END;
--> statement-breakpoint
CREATE TRIGGER `models_name_insert` AFTER INSERT ON `models` BEGIN
	INSERT INTO `name_index` (rowid, name) VALUES (new.id * 2 + 1, replace(new.path, rtrim(new.path, replace(new.path, '/', '')), ''));
END;
--> statement-breakpoint
CREATE TRIGGER `models_name_update` AFTER UPDATE OF `path` ON `models` BEGIN
	DELETE FROM `name_index` WHERE rowid = old.id * 2 + 1;
	INSERT INTO `name_index` (rowid, name) VALUES (new.id * 2 + 1, replace(new.path, rtrim(new.path, replace(new.path, '/', '')), ''));
END;
--> statement-breakpoint
CREATE TRIGGER `models_name_delete` AFTER DELETE ON `models` BEGIN
	DELETE FROM `name_index` WHERE rowid = old.id * 2 + 1;
END;
