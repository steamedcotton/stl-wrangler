import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { Conn, Db } from '../db/client.js';
import { files, folderCovers, items, itemTags, models, photos } from '../db/schema.js';
import { DomainError } from './errors.js';
import { isInside, toAbsolute } from './paths.js';

// Rules for Models, Model Sets, Parts and Items (see GLOSSARY.md and docs/plan.md):
// - A folder is a Model only when the user marks it. Models never nest.
// - A Model Set is a marked folder too (a `models` row with kind 'set'). It may
//   hold Models and STLs at any depth, but never sits inside a Model or a Set.
//   Nothing records what's in a Set: that follows from paths.
// - Every STL under a Model's folder is a Part. Parts have no Item; the Model does.
// - A Standalone STL that becomes a Part gives its tags and photos to the Model.
//   A Part that becomes Standalone starts with no tags.

type FileRow = typeof files.$inferSelect;
type ModelRow = typeof models.$inferSelect;

/** Present Models (not Model Sets). */
export function presentModels(conn: Conn): ModelRow[] {
  return conn
    .select()
    .from(models)
    .where(and(isNull(models.missingSince), eq(models.kind, 'model')))
    .all();
}

/** Present Model Sets. */
export function presentSets(conn: Conn): ModelRow[] {
  return conn
    .select()
    .from(models)
    .where(and(isNull(models.missingSince), eq(models.kind, 'set')))
    .all();
}

/** The present Model Set at or above `relPath`, if any. Sets don't nest, so there is at most one. */
export function containingSet(conn: Conn, relPath: string): ModelRow | undefined {
  return presentSets(conn).find((s) => s.path === relPath || isInside(relPath, s.path));
}

/** The present Model whose folder contains `relPath`, if any. Models don't nest, so there is at most one. */
export function containingModel(conn: Conn, relPath: string): ModelRow | undefined {
  return presentModels(conn).find((m) => isInside(relPath, m.path));
}

/** Files strictly inside `folder`, present or Missing. */
function filesUnder(conn: Conn, folder: string): FileRow[] {
  return conn
    .select()
    .from(files)
    .where(sql`instr(${files.path}, ${folder + '/'}) = 1`)
    .all();
}

function isDirectory(libraryRoot: string, folder: string): boolean {
  return statSync(toAbsolute(libraryRoot, folder), { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function itemIdOf(conn: Conn, target: { modelId: number } | { fileId: number }): number | undefined {
  const where = 'modelId' in target ? eq(items.modelId, target.modelId) : eq(items.fileId, target.fileId);
  return conn.select({ id: items.id }).from(items).where(where).get()?.id;
}

function tagIdsOf(conn: Conn, itemId: number): number[] {
  return conn
    .select({ tagId: itemTags.tagId })
    .from(itemTags)
    .where(eq(itemTags.itemId, itemId))
    .all()
    .map((r) => r.tagId);
}

function addTags(conn: Conn, itemId: number, tagIds: number[]): void {
  if (tagIds.length === 0) return;
  conn
    .insert(itemTags)
    .values(tagIds.map((tagId) => ({ itemId, tagId })))
    .onConflictDoNothing()
    .run();
}

/**
 * Moves the tags and photos of one Item onto another, then deletes the first.
 * A photo Cover comes along if the other Item has no Cover of its own.
 */
function mergeItem(conn: Conn, fromId: number, toId: number): void {
  addTags(conn, toId, tagIdsOf(conn, fromId));
  conn.update(photos).set({ itemId: toId }).where(eq(photos.itemId, fromId)).run();
  const from = conn.select().from(items).where(eq(items.id, fromId)).get();
  const to = conn.select().from(items).where(eq(items.id, toId)).get();
  const toHasCover = to && (to.coverPhotoId ?? to.coverFileId ?? to.coverImage) !== null;
  if (from?.coverPhotoId != null && !toHasCover) {
    conn.update(items).set({ coverPhotoId: from.coverPhotoId }).where(eq(items.id, toId)).run();
  }
  conn.delete(items).where(eq(items.id, fromId)).run();
}

/** Makes a file a Standalone STL with a fresh Item holding `tagIds`. Returns the Item's id. */
function becomeStandalone(conn: Conn, fileId: number, tagIds: number[] = []): number {
  conn.update(files).set({ modelId: null }).where(eq(files.id, fileId)).run();
  const { id } = conn.insert(items).values({ fileId }).returning({ id: items.id }).get();
  addTags(conn, id, tagIds);
  return id;
}

/**
 * Brings a file's Model membership in line with where it sits on disk. Call
 * after every change to a file's path. `file` must reflect its current row.
 */
export function reconcileMembership(conn: Conn, file: FileRow): void {
  if (file.modelId !== null) {
    const current = conn.select().from(models).where(eq(models.id, file.modelId)).get();
    // A Part of a Missing Model waits for settleModels to decide where the Model went.
    // A trashed Model isn't coming back on its own: the Part goes by where it is.
    if (current?.missingSince && current.trashId === null) return;
  }

  const target = containingModel(conn, file.path)?.id ?? null;
  if (target === file.modelId) {
    if (target === null) conn.insert(items).values({ fileId: file.id }).onConflictDoNothing().run();
    return;
  }
  if (target === null) {
    becomeStandalone(conn, file.id);
    return;
  }
  if (file.modelId === null) {
    const own = itemIdOf(conn, { fileId: file.id });
    if (own !== undefined) mergeItem(conn, own, itemIdOf(conn, { modelId: target })!);
  }
  conn.update(files).set({ modelId: target }).where(eq(files.id, file.id)).run();
}

/** Checks that `folder` is a normalized, library-relative folder path other than the root. */
function assertFolderPath(folder: string): void {
  if (folder === '' || folder === '.') throw new DomainError('The library root cannot be a Model or a Model Set');
  if (path.posix.normalize(folder) !== folder || folder.startsWith('/') || folder.endsWith('/')) {
    throw new DomainError(`Not a normalized library path: ${folder}`);
  }
}

/** Marks `folder` as a Model. Its Standalone STLs become Parts and give it their tags and photos. */
export function markModel(conn: Conn, libraryRoot: string, folder: string): ModelRow {
  assertFolderPath(folder);
  if (!isDirectory(libraryRoot, folder)) throw new DomainError(`Not a folder: ${folder}`);

  return conn.transaction((tx) => {
    for (const m of presentModels(tx)) {
      if (m.path === folder) throw new DomainError(`Already a Model: ${folder}`);
      if (isInside(folder, m.path)) throw new DomainError(`${folder} is inside the Model ${m.path}`);
      if (isInside(m.path, folder)) throw new DomainError(`${folder} contains the Model ${m.path}`);
    }
    for (const set of presentSets(tx)) {
      if (set.path === folder) throw new DomainError(`${folder} is a Model Set: unmark it first`);
      if (isInside(set.path, folder)) throw new DomainError(`${folder} contains the Model Set ${set.path}`);
    }
    const stls = filesUnder(tx, folder).filter((f) => f.missingSince === null);
    if (stls.length === 0) throw new DomainError(`${folder} has no STLs`);

    const model = tx.insert(models).values({ path: folder }).returning().get();
    const { id: itemId } = tx.insert(items).values({ modelId: model.id }).returning({ id: items.id }).get();
    for (const f of stls) reconcileMembership(tx, f);
    // The folder's chosen Cover becomes the Model's, winning over a photo Cover an STL brought along.
    const chosen = tx.select().from(folderCovers).where(eq(folderCovers.path, folder)).get();
    if (chosen) {
      tx.update(items)
        .set({ coverPhotoId: null, coverFileId: null, coverImage: chosen.image })
        .where(eq(items.id, itemId))
        .run();
      tx.delete(folderCovers).where(eq(folderCovers.path, folder)).run();
    }
    return model;
  });
}

/**
 * Turns a Model back into a plain folder. Each Part becomes a Standalone STL
 * with a copy of the Model's tags; the Model's photos, and a photo Cover, go to
 * its largest STL.
 */
export function unmarkModel(conn: Conn, modelId: number): void {
  conn.transaction((tx) => {
    const model = tx.select().from(models).where(eq(models.id, modelId)).get();
    if (!model || model.kind !== 'model') throw new DomainError(`No Model with id ${modelId}`);
    if (model.missingSince) throw new DomainError(`The Model ${model.path} is Missing`);

    const parts = tx.select().from(files).where(eq(files.modelId, modelId)).all();
    const present = parts.filter((p) => p.missingSince === null);
    if (present.length === 0) throw new DomainError(`The Model ${model.path} has no STLs on disk`);
    // Largest first; ties broken by path so the choice is predictable.
    const largest = present.reduce((a, b) => (b.size > a.size || (b.size === a.size && b.path < a.path) ? b : a));

    const modelItem = itemIdOf(tx, { modelId })!;
    const tagIds = tagIdsOf(tx, modelItem);
    let largestItem = -1;
    for (const p of parts) {
      const itemId = becomeStandalone(tx, p.id, tagIds);
      if (p.id === largest.id) largestItem = itemId;
    }
    tx.update(photos).set({ itemId: largestItem }).where(eq(photos.itemId, modelItem)).run();
    // A photo Cover follows the photos. A Part or folder image can't be an STL's Cover.
    const { coverPhotoId, coverImage } = tx.select().from(items).where(eq(items.id, modelItem)).get()!;
    if (coverPhotoId !== null) tx.update(items).set({ coverPhotoId }).where(eq(items.id, largestItem)).run();
    // A chosen folder image goes back to the folder's card, if the card can show it (one level down at most).
    if (coverImage !== null && coverImage.split('/').length <= 2) {
      tx.insert(folderCovers)
        .values({ path: model.path, image: coverImage })
        .onConflictDoUpdate({ target: folderCovers.path, set: { image: coverImage } })
        .run();
    }
    // Cascades to the Model's Item and its tags.
    tx.delete(models).where(eq(models.id, modelId)).run();
  });
}

/** `folder` vanished from disk: every Model at or inside it becomes Missing. */
export function folderGone(conn: Conn, folder: string, now = new Date()): void {
  if (folder === '') return;
  conn
    .update(models)
    .set({ missingSince: now })
    .where(
      and(isNull(models.missingSince), or(eq(models.path, folder), sql`instr(${models.path}, ${folder + '/'}) = 1`)),
    )
    .run();
}

/** `folder` exists on disk: a Missing Model at exactly that path is back. */
export function folderSeen(conn: Conn, folder: string): void {
  conn
    .update(models)
    .set({ missingSince: null, relinkPath: null })
    .where(and(eq(models.path, folder), isNotNull(models.missingSince)))
    .run();
}

/**
 * A Part of a Missing Model was re-linked from `oldPath` to `newPath`. If it
 * kept its position inside the Model's folder, note the folder that implies.
 */
export function noteMovedPart(conn: Conn, modelId: number, oldPath: string, newPath: string): void {
  const model = conn.select().from(models).where(eq(models.id, modelId)).get();
  if (!model?.missingSince || model.relinkPath !== null || !isInside(oldPath, model.path)) return;
  const rel = oldPath.slice(model.path.length + 1);
  if (!newPath.endsWith('/' + rel)) return;
  conn
    .update(models)
    .set({ relinkPath: newPath.slice(0, -rel.length - 1) })
    .where(eq(models.id, modelId))
    .run();
}

function canMoveModelTo(conn: Conn, libraryRoot: string, folder: string): boolean {
  if (conn.select({ id: models.id }).from(models).where(eq(models.path, folder)).get()) return false;
  if (presentModels(conn).some((m) => isInside(folder, m.path) || isInside(m.path, folder))) return false;
  if (presentSets(conn).some((s) => isInside(s.path, folder))) return false;
  return isDirectory(libraryRoot, folder);
}

/** Whether a Model Set may be at `folder`: nothing marked there, and no Model or Set around or inside it. */
function canPlaceSetAt(conn: Conn, libraryRoot: string, folder: string): boolean {
  if (conn.select({ id: models.id }).from(models).where(eq(models.path, folder)).get()) return false;
  if (presentModels(conn).some((m) => isInside(folder, m.path))) return false;
  if (presentSets(conn).some((s) => isInside(folder, s.path) || isInside(s.path, folder))) return false;
  return isDirectory(libraryRoot, folder);
}

/**
 * Decides where each Missing Model with re-linked Parts went. Run when the
 * watcher is idle. If all its present Parts sit under the folder they imply,
 * the Model moves there. Otherwise its Parts were scattered: they become
 * Standalone STLs and the Model stays Missing.
 */
export function settleModels(db: Db, libraryRoot: string): void {
  db.transaction((tx) => {
    const missing = tx
      .select()
      .from(models)
      .where(and(isNotNull(models.missingSince), isNull(models.trashId), eq(models.kind, 'model')))
      .all();
    for (const model of missing) {
      const present = tx
        .select()
        .from(files)
        .where(and(eq(files.modelId, model.id), isNull(files.missingSince)))
        .all();
      if (present.length === 0) continue;

      const target = model.relinkPath;
      if (
        target !== null &&
        present.every((f) => isInside(f.path, target)) &&
        canMoveModelTo(tx, libraryRoot, target)
      ) {
        tx.update(models)
          .set({ path: target, missingSince: null, relinkPath: null })
          .where(eq(models.id, model.id))
          .run();
        // Standalone STLs already in the new folder become Parts too.
        for (const f of filesUnder(tx, target)) if (f.missingSince === null) reconcileMembership(tx, f);
        continue;
      }

      tx.update(models).set({ relinkPath: null }).where(eq(models.id, model.id)).run();
      for (const f of present) {
        tx.update(files).set({ modelId: null }).where(eq(files.id, f.id)).run();
        reconcileMembership(tx, { ...f, modelId: null });
      }
    }

    // A Missing Set follows where the STLs inside it were re-linked (see noteMovedInSet).
    const missingSets = tx
      .select()
      .from(models)
      .where(and(isNotNull(models.missingSince), isNull(models.trashId), eq(models.kind, 'set')))
      .all();
    for (const set of missingSets) {
      const target = set.relinkPath;
      if (target === null) continue;
      if (canPlaceSetAt(tx, libraryRoot, target)) {
        tx.update(models)
          .set({ path: target, missingSince: null, relinkPath: null })
          .where(eq(models.id, set.id))
          .run();
      } else {
        tx.update(models).set({ relinkPath: null }).where(eq(models.id, set.id)).run();
      }
    }
  });
}

/**
 * An STL was re-linked from `oldPath` to `newPath`. If it was inside a Missing
 * Model Set and kept its position inside the Set's folder, note the folder
 * that implies, as `noteMovedPart` does for Models.
 */
export function noteMovedInSet(conn: Conn, oldPath: string, newPath: string): void {
  const sets = conn
    .select()
    .from(models)
    .where(and(eq(models.kind, 'set'), isNotNull(models.missingSince), isNull(models.trashId)))
    .all();
  const set = sets.find((s) => isInside(oldPath, s.path));
  if (!set || set.relinkPath !== null) return;
  const rel = oldPath.slice(set.path.length + 1);
  if (!newPath.endsWith('/' + rel)) return;
  conn
    .update(models)
    .set({ relinkPath: newPath.slice(0, -rel.length - 1) })
    .where(eq(models.id, set.id))
    .run();
}

/** Marks `folder` as a Model Set. Models and STLs inside it stay as they are. */
export function markSet(conn: Conn, libraryRoot: string, folder: string): ModelRow {
  assertFolderPath(folder);
  if (!isDirectory(libraryRoot, folder)) throw new DomainError(`Not a folder: ${folder}`);
  return conn.transaction((tx) => {
    const marked = tx
      .select()
      .from(models)
      .where(and(eq(models.path, folder), isNull(models.missingSince)))
      .get();
    if (marked) {
      throw new DomainError(
        marked.kind === 'set' ? `Already a Model Set: ${folder}` : `${folder} is a Model: unmark it first`,
      );
    }
    const model = presentModels(tx).find((m) => isInside(folder, m.path));
    if (model) throw new DomainError(`${folder} is inside the Model ${model.path}`);
    for (const s of presentSets(tx)) {
      if (isInside(folder, s.path)) throw new DomainError(`${folder} is inside the Model Set ${s.path}`);
      if (isInside(s.path, folder)) throw new DomainError(`${folder} contains the Model Set ${s.path}`);
    }
    if (filesUnder(tx, folder).every((f) => f.missingSince !== null)) throw new DomainError(`${folder} has no STLs`);

    const set = tx.insert(models).values({ path: folder, kind: 'set' }).returning().get();
    const chosen = tx.select().from(folderCovers).where(eq(folderCovers.path, folder)).get();
    tx.insert(items)
      .values({ modelId: set.id, coverImage: chosen?.image ?? null })
      .run();
    if (chosen) tx.delete(folderCovers).where(eq(folderCovers.path, folder)).run();
    return set;
  });
}

/**
 * Turns a Model Set back into a plain folder. Its own tags, Print Photos and
 * chosen Cover are deleted (the photo files are cleared later by
 * clearOrphanPhotos); a chosen image the folder's card can show goes back to
 * the folder. Models and STLs inside are untouched.
 */
export function unmarkSet(conn: Conn, setId: number): void {
  conn.transaction((tx) => {
    const set = tx.select().from(models).where(eq(models.id, setId)).get();
    if (!set || set.kind !== 'set') throw new DomainError(`No Model Set with id ${setId}`);
    if (set.missingSince) throw new DomainError(`The Model Set ${set.path} is Missing`);
    const item = tx.select().from(items).where(eq(items.modelId, setId)).get();
    if (item?.coverImage != null && item.coverImage.split('/').length <= 2) {
      tx.insert(folderCovers)
        .values({ path: set.path, image: item.coverImage })
        .onConflictDoUpdate({ target: folderCovers.path, set: { image: item.coverImage } })
        .run();
    }
    // Cascades to the Set's Item, its tags and its photo records.
    tx.delete(models).where(eq(models.id, setId)).run();
  });
}
