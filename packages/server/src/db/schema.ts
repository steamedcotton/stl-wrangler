import { sql } from 'drizzle-orm';
import { check, index, integer, primaryKey, sqliteTable, text, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

// The filesystem is the source of truth for which files and folders exist and
// where. These tables only hold what the filesystem can't, keyed so that
// metadata follows a file when it moves (see `hash` and `missingSince`).
// Vocabulary (Model, Part, Item, Missing, ...) is defined in GLOSSARY.md.

/**
 * A folder the user marked: a Model (one printable thing; its STLs are its
 * Parts) or a Model Set (a group of Models and STLs released together; what's
 * inside is decided by location, so nothing points back at it).
 */
export const models = sqliteTable('models', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind', { enum: ['model', 'set'] })
    .notNull()
    .default('model'),
  /** Folder path relative to the library root, forward slashes, no trailing slash. */
  path: text('path').notNull().unique(),
  /** Set when the folder disappears from disk. Kept so the Model can be re-linked. */
  missingSince: integer('missing_since', { mode: 'timestamp_ms' }),
  /**
   * While the Model is Missing: the folder its re-linked Parts imply it moved
   * to. `settleModels` checks it once the watcher is idle.
   */
  relinkPath: text('relink_path'),
  /** Set while the Model is in the Trash; `path` is then its place in the trash folder. */
  trashId: integer('trash_id').references((): AnySQLiteColumn => trash.id, { onDelete: 'cascade' }),
});

/** One STL on disk. Belongs to a Model (a Part) or stands alone. */
export const files = sqliteTable(
  'files',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Relative to the library root, forward slashes. */
    path: text('path').notNull().unique(),
    /** xxhash64 hex of the contents. Used to re-link a file moved outside the app. */
    hash: text('hash'),
    size: integer('size').notNull(),
    mtimeMs: integer('mtime_ms').notNull(),
    /**
     * Set when the file disappears from disk. The record is kept so that if a
     * file with the same hash shows up elsewhere, its metadata is re-linked.
     */
    missingSince: integer('missing_since', { mode: 'timestamp_ms' }),
    /**
     * Set while the file is in the Trash (on its own, or in a trashed Model).
     * `path` is then its place in the trash folder and `missingSince` is set,
     * so it counts as absent everywhere; but it is never re-linked.
     */
    trashId: integer('trash_id').references((): AnySQLiteColumn => trash.id, { onDelete: 'cascade' }),
    /** The Model this STL is a Part of; null for a Standalone STL. */
    modelId: integer('model_id').references((): AnySQLiteColumn => models.id, { onDelete: 'set null' }),
  },
  (t) => [index('files_hash_idx').on(t.hash), index('files_model_idx').on(t.modelId)],
);

/**
 * What carries tags and print photos: exactly one of a Model or a Standalone
 * STL. Parts have no Item of their own.
 */
export const items = sqliteTable(
  'items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    modelId: integer('model_id')
      .unique()
      .references(() => models.id, { onDelete: 'cascade' }),
    fileId: integer('file_id')
      .unique()
      .references(() => files.id, { onDelete: 'cascade' }),
    // A Cover the user chose; at most one is set. All null: the default Cover.
    /** One of this Item's Print Photos. */
    coverPhotoId: integer('cover_photo_id').references((): AnySQLiteColumn => photos.id, { onDelete: 'set null' }),
    /** A Part of this Model, shown by its Thumbnail. */
    coverFileId: integer('cover_file_id').references((): AnySQLiteColumn => files.id, { onDelete: 'set null' }),
    /** An image in this Model's or Set's folder, relative to the folder. */
    coverImage: text('cover_image'),
    /** For a Model Set: one of its Models, shown by that Model's Cover. */
    coverModelId: integer('cover_model_id').references((): AnySQLiteColumn => models.id, { onDelete: 'set null' }),
  },
  // At most one cover column is set: enforced by triggers in 0003_prints.sql
  // (SQLite can't add a CHECK without rebuilding the table, and rebuilding
  // `items` would cascade-delete its tags and photos).
  (t) => [check('items_one_target', sql`(${t.modelId} IS NULL) <> (${t.fileId} IS NULL)`)],
);

export const tags = sqliteTable('tags', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Stored without the leading '#', lowercase. */
  name: text('name').notNull().unique(),
});

export const itemTags = sqliteTable(
  'item_tags',
  {
    itemId: integer('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.tagId] })],
);

/** Photos of real-world prints. Image files live in `<dataDir>/photos/`. */
export const photos = sqliteTable('photos', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  itemId: integer('item_id')
    .notNull()
    .references(() => items.id, { onDelete: 'cascade' }),
  /** File name inside `<dataDir>/photos/`. */
  storedName: text('stored_name').notNull(),
  /** A smaller copy rendered by the browser, for cards and the gallery; null if it couldn't make one. */
  previewName: text('preview_name'),
  /** The name the file had when it was uploaded. */
  originalName: text('original_name'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * Something deleted in the app: a Model Set, a Model, a Standalone STL, a
 * Part or a plain folder. It sits
 * in `<dataDir>/trash/<storedName>/` until restored or cleaned up. Its file
 * and Model records point here (trash_id) and keep their tags and photos.
 */
export const trash = sqliteTable('trash', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind', { enum: ['set', 'model', 'stl', 'part', 'folder'] }).notNull(),
  /** Where it was, library-relative. */
  originalPath: text('original_path').notNull(),
  /** Folder name inside `<dataDir>/trash/`. */
  storedName: text('stored_name').notNull().unique(),
  trashedAt: integer('trashed_at', { mode: 'timestamp_ms' }).notNull(),
  /** For a Part: its Model, so it can go back into the Model's folder even if that moved. */
  modelId: integer('model_id').references((): AnySQLiteColumn => models.id, { onDelete: 'set null' }),
  /** For a Part: its path inside the Model's folder. */
  partPath: text('part_path'),
});

/**
 * The Cover a user chose for a plain folder's card: an image directly in it
 * or one level down. Folders otherwise live only on disk; this follows a
 * folder moved or renamed in the app, and is ignored once the image is gone.
 */
export const folderCovers = sqliteTable('folder_covers', {
  /** Folder path, library-relative. */
  path: text('path').primaryKey(),
  /** The image, relative to the folder. */
  image: text('image').notNull(),
});
