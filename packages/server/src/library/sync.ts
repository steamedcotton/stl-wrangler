import { and, eq, isNotNull } from 'drizzle-orm';
import { stat } from 'node:fs/promises';
import type { Db } from '../db/client.js';
import { files } from '../db/schema.js';
import { hashFile } from './hash.js';
import { toAbsolute } from './paths.js';

// Brings the database in line with the disk, one file at a time. Called for
// every file on startup and for every watcher event after that. The disk
// always wins: these functions never change files, only records.

/** A file exists at `relPath`: create, update, or re-link its record. */
export async function fileSeen(db: Db, libraryRoot: string, relPath: string): Promise<void> {
  const abs = toAbsolute(libraryRoot, relPath);
  const st = await stat(abs);
  const existing = db.select().from(files).where(eq(files.path, relPath)).get();

  if (existing && existing.size === st.size && existing.mtimeMs === Math.trunc(st.mtimeMs) && existing.hash) {
    if (existing.missingSince) {
      db.update(files).set({ missingSince: null }).where(eq(files.id, existing.id)).run();
    }
    return;
  }

  const hash = await hashFile(abs);
  const fields = { hash, size: st.size, mtimeMs: Math.trunc(st.mtimeMs), missingSince: null };

  if (existing) {
    db.update(files).set(fields).where(eq(files.id, existing.id)).run();
    return;
  }

  // New path. If a missing record has the same contents, the file was moved
  // outside the app: move that record here so its tags and photos follow.
  const moved = db
    .select()
    .from(files)
    .where(and(eq(files.hash, hash), isNotNull(files.missingSince)))
    .get();
  if (moved) {
    db.update(files).set({ ...fields, path: relPath }).where(eq(files.id, moved.id)).run();
    return;
  }

  db.insert(files).values({ ...fields, path: relPath }).run();
}

/**
 * The file at `relPath` is gone. Keep the record but mark it missing, so a
 * later `fileSeen` with the same hash can re-link it.
 */
export function fileGone(db: Db, relPath: string, now = new Date()): void {
  db.update(files).set({ missingSince: now }).where(eq(files.path, relPath)).run();
}
