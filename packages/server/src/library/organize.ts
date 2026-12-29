import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { lstat, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Conn, Db, Tx } from '../db/client.js';
import { files, folderCovers, items, itemTags, models, photos, tags } from '../db/schema.js';
import { isDataPath, type LibraryContext } from './browse.js';
import { DomainError } from './errors.js';
import {
  containingModel,
  containingSet,
  markModel,
  markSet,
  presentModels,
  presentSets,
  reconcileMembership,
  unmarkModel,
  unmarkSet,
} from './models.js';
import { isInside, isNormalized, isStl, joinPath, parentOf, toAbsolute } from './paths.js';

// Changes the user makes through the app: create folders, move and rename,
// mark and unmark Models. Each one changes the disk first, then updates the
// records directly, so the watcher's later events for it find nothing to do.
// Every operation can be previewed: same checks, nothing changed, and the
// warnings the user should see before confirming.

export interface Move {
  from: string;
  to: string;
}

class Rollback extends Error {}

/** Runs `fn` in a transaction and returns its warnings. With `preview`, rolls everything back. */
function inTransaction(db: Db, preview: boolean, fn: (tx: Tx) => string[]): string[] {
  let warnings: string[] = [];
  try {
    db.transaction((tx) => {
      warnings = fn(tx);
      if (preview) throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  return warnings;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Checks a file or folder name typed by the user. Returns it trimmed. */
export function validName(name: string): string {
  const n = name.trim();
  if (n === '' || n === '.' || n === '..' || /[/\\\0]/.test(n)) throw new DomainError(`Not a valid name: “${name}”`);
  if (n.startsWith('.')) throw new DomainError('Names starting with “.” are hidden; choose another name');
  if (Buffer.byteLength(n) > 255) throw new DomainError('That name is too long');
  return n;
}

function assertPath(relPath: string, what: string): void {
  if (!isNormalized(relPath) || isDataPath(relPath)) throw new DomainError(`Not a usable ${what}: ${relPath}`);
}

/** What an Item would carry across a Model boundary: its tags and photo count. */
function baggage(conn: Conn, target: { fileId: number } | { modelId: number }): { tags: string[]; photos: number } {
  const item = conn
    .select({ id: items.id })
    .from(items)
    .where('fileId' in target ? eq(items.fileId, target.fileId) : eq(items.modelId, target.modelId))
    .get();
  if (!item) return { tags: [], photos: 0 };
  const tagNames = conn
    .select({ name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(eq(itemTags.itemId, item.id))
    .all()
    .map((t) => t.name)
    .sort();
  const photoCount = conn.select({ id: photos.id }).from(photos).where(eq(photos.itemId, item.id)).all().length;
  return { tags: tagNames, photos: photoCount };
}

/** Present files at `relPath` or under it. */
function presentFilesAt(conn: Conn, relPath: string) {
  return conn
    .select()
    .from(files)
    .where(
      and(isNull(files.missingSince), or(eq(files.path, relPath), sql`instr(${files.path}, ${relPath + '/'}) = 1`)),
    )
    .all();
}

// ---------------------------------------------------------------- folders

/** Creates `name` inside `parent`. Returns the new folder's path. */
export async function createFolder(ctx: LibraryContext, parent: string, name: string): Promise<string> {
  if (parent !== '') assertPath(parent, 'folder');
  const folder = joinPath(parent, validName(name));
  if (isDataPath(folder)) throw new DomainError('That name is reserved');
  if (!(await stat(toAbsolute(ctx.libraryRoot, parent)).catch(() => null))?.isDirectory()) {
    throw new DomainError(`Not a folder: ${parent || 'the library'}`);
  }
  try {
    await mkdir(toAbsolute(ctx.libraryRoot, folder));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new DomainError(`${folder} already exists`);
    throw err;
  }
  return folder;
}

// ------------------------------------------------------------ move/rename

/** Validates a batch of moves before anything changes. Returns the warnings for the user. */
async function checkMoves(ctx: LibraryContext, moves: Move[]): Promise<string[]> {
  if (moves.length === 0) throw new DomainError('Nothing to move');
  const warnings: string[] = [];
  const targets = new Set<string>();
  const sources = moves.map((m) => m.from);

  for (const { from, to } of moves) {
    assertPath(from, 'path');
    assertPath(to, 'destination');
    if (from === '' || to === '') throw new DomainError('The library itself cannot be moved');
    if (from === to) throw new DomainError(`${path.posix.basename(from)} is already there`);
    if (sources.some((s) => s !== from && isInside(from, s))) {
      throw new DomainError(`${from} is inside ${sources.find((s) => isInside(from, s))}, which is also being moved`);
    }
    if (targets.has(to)) throw new DomainError(`Two items would both end up at ${to}`);
    targets.add(to);

    const st = await lstat(toAbsolute(ctx.libraryRoot, from)).catch(() => null);
    if (!st) throw new DomainError(`${from} no longer exists`);
    const isDir = st.isDirectory();
    if (!isDir && !(st.isFile() && isStl(from))) throw new DomainError(`Only STLs and folders can be moved: ${from}`);
    if (!isDir && !isStl(to)) throw new DomainError(`An STL’s name must end in .stl`);
    if (isDir && isInside(to, from)) throw new DomainError(`A folder can’t be moved into itself`);

    if (!(await stat(toAbsolute(ctx.libraryRoot, parentOf(to))).catch(() => null))?.isDirectory()) {
      throw new DomainError(`Not a folder: ${parentOf(to) || 'the library'}`);
    }
    const existing = await lstat(toAbsolute(ctx.libraryRoot, to)).catch(() => null);
    // On a case-insensitive disk, renaming orc.stl to Orc.stl finds the file itself.
    const sameFile = existing && existing.ino === st.ino && existing.dev === st.dev;
    if (existing && !sameFile) throw new DomainError(`${to} already exists`);

    const sourceModel = containingModel(ctx.db, from);
    const destModel = containingModel(ctx.db, to);
    if (isDir) {
      const movingSet = presentSets(ctx.db).find((x) => x.path === from || isInside(x.path, from));
      if (movingSet && destModel) {
        throw new DomainError(`Models can’t contain Model Sets: ${movingSet.path} can’t go inside ${destModel.path}`);
      }
      const destSet = containingSet(ctx.db, parentOf(to));
      if (movingSet && destSet && destSet.id !== movingSet.id) {
        throw new DomainError(`Model Sets can’t contain Model Sets: ${movingSet.path} can’t go inside ${destSet.path}`);
      }
    }
    if (isDir && destModel) {
      const nested = presentModels(ctx.db).find((m) => m.path === from || isInside(m.path, from));
      if (nested)
        throw new DomainError(`Models can’t contain Models: ${nested.path} can’t go inside ${destModel.path}`);
    }
    if (destModel?.id === sourceModel?.id) continue;

    const moving = presentFilesAt(ctx.db, from);
    if (destModel) {
      const carrying = moving.filter((f) => {
        if (f.modelId !== null) return false;
        const b = baggage(ctx.db, { fileId: f.id });
        return b.tags.length > 0 || b.photos > 0;
      });
      if (carrying.length > 0) {
        const who = carrying.length === 1 ? path.posix.basename(carrying[0]!.path) : plural(carrying.length, 'STL');
        warnings.push(`The tags and photos of ${who} will move to the Model ${path.posix.basename(destModel.path)}.`);
      }
    }
    if (sourceModel && moving.length > 0) {
      const who = moving.length === 1 ? path.posix.basename(moving[0]!.path) : plural(moving.length, 'STL');
      const into = destModel ? `join the Model ${path.posix.basename(destModel.path)}` : 'start with no tags';
      warnings.push(`${who} will leave the Model ${path.posix.basename(sourceModel.path)} and ${into}.`);
    }
  }
  return warnings;
}

/**
 * A chosen Cover image is stored relative to its folder or Model. When a
 * subfolder holding it moves, rewrite the choice if the image is still
 * somewhere the folder or Model may use; otherwise it goes stale (and the
 * default shows), as when the image is deleted.
 */
function followChosenImages(tx: Tx, from: string, to: string): void {
  const moved = (image: string) => (isInside(image, from) ? to + image.slice(from.length) : null);
  const relativeTo = (folder: string, p: string) => (folder === '' ? p : p.slice(folder.length + 1));

  for (const row of tx.select().from(folderCovers).all()) {
    const now = moved(joinPath(row.path, row.image));
    // A folder card may use images in it or one level down.
    if (now && isInside(now, row.path) && relativeTo(row.path, now).split('/').length <= 2) {
      tx.update(folderCovers)
        .set({ image: relativeTo(row.path, now) })
        .where(eq(folderCovers.path, row.path))
        .run();
    }
  }
  for (const m of [...presentModels(tx), ...presentSets(tx)]) {
    const item = tx.select().from(items).where(eq(items.modelId, m.id)).get();
    if (!item || item.coverImage === null) continue;
    const now = moved(joinPath(m.path, item.coverImage));
    if (now && isInside(now, m.path)) {
      tx.update(items)
        .set({ coverImage: relativeTo(m.path, now) })
        .where(eq(items.id, item.id))
        .run();
    }
  }
}

/** Updates the records after `from` was moved to `to` on disk. */
function applyMove(db: Db, { from, to }: Move): void {
  type PathColumn = typeof files.path | typeof models.path | typeof folderCovers.path;
  const under = (column: PathColumn, p: string) => or(eq(column, p), sql`instr(${column}, ${p + '/'}) = 1`);
  const moved = (column: PathColumn) => sql`${to} || substr(${column}, length(${from}) + 1)`;

  db.transaction((tx) => {
    // Nothing was on disk at `to`, so records there are stale. Clear them so
    // the paths are free (unique) for what moved in.
    tx.delete(files).where(under(files.path, to)).run();
    tx.delete(models).where(under(models.path, to)).run();
    tx.delete(folderCovers).where(under(folderCovers.path, to)).run();

    tx.update(files)
      .set({ path: moved(files.path) })
      .where(and(isNull(files.missingSince), under(files.path, from)))
      .run();
    tx.update(models)
      .set({ path: moved(models.path) })
      .where(and(isNull(models.missingSince), under(models.path, from)))
      .run();
    // A folder's chosen Cover follows it. Its image is stored relative to the folder.
    tx.update(folderCovers)
      .set({ path: moved(folderCovers.path) })
      .where(under(folderCovers.path, from))
      .run();

    followChosenImages(tx, from, to);

    // Moving across a Model's boundary changes which Items exist.
    for (const f of presentFilesAt(tx, to)) reconcileMembership(tx, f);
  });
}

/**
 * Moves files and folders. With `preview`, only checks the batch and returns
 * the warnings. A batch is checked as a whole before anything moves.
 */
export async function movePaths(ctx: LibraryContext, moves: Move[], { preview = false } = {}): Promise<string[]> {
  const warnings = await checkMoves(ctx, moves);
  if (preview) return warnings;
  for (const m of moves) {
    await rename(toAbsolute(ctx.libraryRoot, m.from), toAbsolute(ctx.libraryRoot, m.to));
    applyMove(ctx.db, m);
  }
  return warnings;
}

/** Moves each of `paths` into `folder`, keeping its name. */
export function moveInto(ctx: LibraryContext, paths: string[], folder: string, opts: { preview?: boolean } = {}) {
  return movePaths(
    ctx,
    paths.map((p) => ({ from: p, to: joinPath(folder, path.posix.basename(p)) })),
    opts,
  );
}

export function renamePath(ctx: LibraryContext, from: string, name: string, opts: { preview?: boolean } = {}) {
  return movePaths(ctx, [{ from, to: joinPath(parentOf(from), validName(name)) }], opts);
}

// ---------------------------------------------------------- mark/unmark

/** Marks each folder as a Model, all or none. Returns the warnings. */
export function markModels(ctx: LibraryContext, folders: string[], { preview = false } = {}): string[] {
  if (folders.length === 0) throw new DomainError('No folders given');
  return inTransaction(ctx.db, preview, (tx) => {
    const warnings: string[] = [];
    for (const folder of folders) {
      const carrying = presentFilesAt(tx, folder).filter((f) => {
        if (f.modelId !== null) return false;
        const b = baggage(tx, { fileId: f.id });
        return b.tags.length > 0 || b.photos > 0;
      });
      // markModel checks the folder (and nesting against Models marked earlier in this batch).
      markModel(tx, ctx.libraryRoot, folder);
      if (carrying.length > 0) {
        warnings.push(
          `${plural(carrying.length, 'STL')} in ${path.posix.basename(folder)} ${carrying.length === 1 ? 'has' : 'have'} tags or photos. They will move to the new Model.`,
        );
      }
    }
    return warnings;
  });
}

/** Turns a Model back into a plain folder. Returns the warnings. */
export function unmark(ctx: LibraryContext, modelId: number, { preview = false } = {}): string[] {
  return inTransaction(ctx.db, preview, (tx) => {
    const model = tx.select().from(models).where(eq(models.id, modelId)).get();
    if (!model || model.kind !== 'model') throw new DomainError(`No Model with id ${modelId}`);
    const { tags: tagNames, photos: photoCount } = baggage(tx, { modelId });
    const parts = presentFilesAt(tx, model.path).filter((f) => f.modelId === modelId);
    const largest = [...parts].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))[0];

    unmarkModel(tx, modelId);

    const warnings: string[] = [];
    if (tagNames.length > 0) {
      warnings.push(
        `Each of its ${plural(parts.length, 'STL')} will get the Model’s tags: ${tagNames.map((t) => `#${t}`).join(' ')}.`,
      );
    }
    if (photoCount > 0 && largest) {
      warnings.push(
        `Its ${plural(photoCount, 'photo')} will go to its largest STL, ${path.posix.basename(largest.path)}.`,
      );
    }
    return warnings;
  });
}

/** Marks a folder as a Model Set. Returns the warnings. */
export function markSetOp(ctx: LibraryContext, folder: string, { preview = false } = {}): string[] {
  return inTransaction(ctx.db, preview, (tx) => {
    markSet(tx, ctx.libraryRoot, folder);
    return [];
  });
}

/**
 * Turns a Model Set back into a plain folder. Returns the warnings, which
 * list what is lost: the Set's own tags, Print Photos and chosen Cover.
 */
export function unmarkSetOp(ctx: LibraryContext, setId: number, { preview = false } = {}): string[] {
  return inTransaction(ctx.db, preview, (tx) => {
    const set = tx.select().from(models).where(eq(models.id, setId)).get();
    if (!set || set.kind !== 'set') throw new DomainError(`No Model Set with id ${setId}`);
    const { tags: tagNames, photos: photoCount } = baggage(tx, { modelId: setId });
    const item = tx.select().from(items).where(eq(items.modelId, setId)).get();
    const hasCover = item && (item.coverPhotoId ?? item.coverImage ?? item.coverModelId) !== null;

    unmarkSet(tx, setId);

    const lost = [
      tagNames.length > 0 && `its ${plural(tagNames.length, 'tag')} (${tagNames.map((t) => `#${t}`).join(' ')})`,
      photoCount > 0 && `its ${plural(photoCount, 'Print Photo')}`,
      hasCover && 'its chosen Cover',
    ].filter((x): x is string => typeof x === 'string');
    const warnings = [
      `${path.posix.basename(set.path)} will be a plain folder again. The Models and STLs inside it stay as they are.`,
    ];
    if (lost.length > 0) warnings.push(`The Model Set’s ${lost.join(', ').replace(/^its /, '')} will be deleted.`);
    // A plain unmark with nothing to lose still asks: it is a change of kind.
    return warnings;
  });
}
