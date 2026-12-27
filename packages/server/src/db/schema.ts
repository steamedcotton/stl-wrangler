import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// The filesystem is the source of truth for which files exist and where.
// These tables only hold what the filesystem can't, keyed so that metadata
// follows a file when it moves (see `hash` and `missingSince`).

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
  },
  (t) => [index('files_hash_idx').on(t.hash)],
);

export const tags = sqliteTable('tags', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Stored without the leading '#', lowercase. */
  name: text('name').notNull().unique(),
});

export const fileTags = sqliteTable(
  'file_tags',
  {
    fileId: integer('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.tagId] })],
);

/** Photos of real-world prints. Image files live in `<dataDir>/photos/`. */
export const photos = sqliteTable('photos', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileId: integer('file_id')
    .notNull()
    .references(() => files.id, { onDelete: 'cascade' }),
  /** File name inside `<dataDir>/photos/`. */
  storedName: text('stored_name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});
