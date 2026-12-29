import { and, desc, eq, isNotNull, isNull, like, or } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Db } from '../db/client.js';
import { files, models } from '../db/schema.js';
import { hashFile } from './hash.js';
import { noteMovedInSet, noteMovedPart, reconcileMembership } from './models.js';
import { toAbsolute } from './paths.js';

// Brings the database in line with the disk, one file at a time. Called for
// every file on startup and for every watcher event after that. The disk
// always wins: these functions never change files, only records.

/**
 * A file exists at `relPath`: create, update, or re-link its record. Pass
 * `knownHash` when the caller has just hashed the contents (e.g. an upload)
 * to skip reading the file again.
 */
export async function fileSeen(db: Db, libraryRoot: string, relPath: string, knownHash?: string): Promise<void> {
  const abs = toAbsolute(libraryRoot, relPath);
  const st = await stat(abs);
  const existing = db.select().from(files).where(eq(files.path, relPath)).get();

  if (existing && existing.size === st.size && existing.mtimeMs === Math.trunc(st.mtimeMs) && existing.hash) {
    db.transaction((tx) => {
      if (existing.missingSince) {
        tx.update(files).set({ missingSince: null }).where(eq(files.id, existing.id)).run();
      }
      reconcileMembership(tx, { ...existing, missingSince: null });
    });
    return;
  }

  const hash = knownHash ?? (await hashFile(abs));
  const fields = { hash, size: st.size, mtimeMs: Math.trunc(st.mtimeMs), missingSince: null };

  db.transaction((tx) => {
    if (existing) {
      tx.update(files).set(fields).where(eq(files.id, existing.id)).run();
      reconcileMembership(tx, { ...existing, ...fields });
      return;
    }

    // New path. If a missing record has the same contents, the file was moved
    // outside the app: move that record here so its tags and photos follow.
    // With several candidates, the most recently missing one is the likeliest.
    const moved = tx
      .select()
      .from(files)
      // Trashed records are absent too, but stay in the Trash: a copy
      // appearing elsewhere is a new STL, not the trashed one coming back.
      .where(and(eq(files.hash, hash), isNotNull(files.missingSince), isNull(files.trashId)))
      .orderBy(desc(files.missingSince), desc(files.id))
      .get();
    if (moved) {
      if (moved.modelId !== null) noteMovedPart(tx, moved.modelId, moved.path, relPath);
      noteMovedInSet(tx, moved.path, relPath);
      tx.update(files)
        .set({ ...fields, path: relPath })
        .where(eq(files.id, moved.id))
        .run();
      reconcileMembership(tx, { ...moved, ...fields, path: relPath });
      return;
    }

    const row = tx
      .insert(files)
      .values({ ...fields, path: relPath })
      .returning()
      .get();
    reconcileMembership(tx, row);
  });
}

/**
 * The file at `relPath` is gone. Keep the record but mark it missing, so a
 * later `fileSeen` with the same hash can re-link it.
 */
export function fileGone(db: Db, relPath: string, now = new Date()): void {
  db.update(files).set({ missingSince: now }).where(eq(files.path, relPath)).run();
}

/**
 * Marks as Missing every file and Model that vanished while the app wasn't
 * running. Run before the watcher's initial scan: the scan only reports what
 * exists, and a moved file can only re-link to a record already Missing.
 */
export function markVanished(db: Db, libraryRoot: string, now = new Date()): void {
  db.transaction((tx) => {
    const present = tx.select({ id: files.id, path: files.path }).from(files).where(isNull(files.missingSince)).all();
    for (const f of present) {
      if (!existsSync(toAbsolute(libraryRoot, f.path))) {
        tx.update(files).set({ missingSince: now }).where(eq(files.id, f.id)).run();
      }
    }
    const presentModels = tx.select().from(models).where(isNull(models.missingSince)).all();
    for (const m of presentModels) {
      if (!existsSync(toAbsolute(libraryRoot, m.path))) {
        tx.update(models).set({ missingSince: now }).where(eq(models.id, m.id)).run();
      }
    }
  });
}

/** SQL: `column` is a hidden path (some segment starts with '.'). */
const hidden = (column: typeof files.path | typeof models.path) => or(like(column, '.%'), like(column, '%/.%'));

/**
 * Deletes records of hidden files and folders, which the app ignores (see
 * `isHidden`). Trashed records live in the hidden data folder on purpose and
 * are kept.
 */
export function forgetHidden(db: Db): void {
  db.transaction((tx) => {
    tx.delete(files)
      .where(and(isNull(files.trashId), hidden(files.path)))
      .run();
    tx.delete(models)
      .where(and(isNull(models.trashId), hidden(models.path)))
      .run();
  });
}
