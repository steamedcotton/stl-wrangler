import type { CleanupSummary, TrashEntry } from '@stl-wrangler/shared';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql, sum } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Conn } from '../db/client.js';
import { files, folderCovers, models, trash } from '../db/schema.js';
import { isDataPath, type LibraryContext } from './browse.js';
import { DomainError } from './errors.js';
import { presentModels, presentSets, reconcileMembership } from './models.js';
import { isHidden, isInside, isNormalized, joinPath, parentOf, toAbsolute, toRelative } from './paths.js';
import { clearOrphanPhotos } from './photos.js';
import { pruneTags } from './tags.js';
import { thumbnailUrl } from './thumbnails.js';

// The Trash (ADR 0002). Deleting moves a Model's folder, a Standalone STL, a
// Part or a plain folder (with any STLs and Models in it) into
// <dataDir>/trash/<storedName>/ and points its records there,
// keeping their tags and photos. A trashed record has `missingSince` set, so
// it's absent everywhere, and `trashId` set, so it's never re-linked or
// forgotten as Missing. Restore moves it back; Clean-up deletes it for good.

/** STLs Missing for longer than this are forgotten by Clean-up. */
export const MISSING_DAYS = 30;

type FileRow = typeof files.$inferSelect;
type ModelRow = typeof models.$inferSelect;
type Target =
  | { kind: 'set'; path: string; model: ModelRow }
  | { kind: 'model'; path: string; model: ModelRow }
  | { kind: 'stl'; path: string; file: FileRow }
  | { kind: 'part'; path: string; file: FileRow; model: ModelRow }
  | { kind: 'folder'; path: string };

const trashDir = (ctx: LibraryContext) => path.join(ctx.dataDir, 'trash');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** `p` itself or anything under it. */
const at = (column: typeof files.path | typeof models.path, p: string) =>
  or(eq(column, p), sql`instr(${column}, ${p + '/'}) = 1`);
/** `column`'s path with the prefix `from` swapped for `to`. */
const swapped = (column: typeof files.path | typeof models.path, from: string, to: string) =>
  sql`${to} || substr(${column}, length(${from}) + 1)`;

async function resolve(ctx: LibraryContext, p: string): Promise<Target> {
  const conn = ctx.db;
  if (!isNormalized(p) || p === '' || isDataPath(p) || isHidden(p)) throw new DomainError(`Not a usable path: ${p}`);
  const model = conn
    .select()
    .from(models)
    .where(and(eq(models.path, p), isNull(models.missingSince)))
    .get();
  if (model) return { kind: model.kind, path: p, model };
  const file = conn
    .select()
    .from(files)
    .where(and(eq(files.path, p), isNull(files.missingSince)))
    .get();
  if (!file) {
    const st = await lstat(toAbsolute(ctx.libraryRoot, p)).catch(() => null);
    if (!st?.isDirectory()) throw new DomainError(`${p} isn’t a folder, a Model or an STL in the library`);
    const around = presentModels(conn).find((m) => isInside(p, m.path));
    if (around) {
      throw new DomainError(
        `${path.posix.basename(p)} is inside the Model ${path.posix.basename(around.path)}: delete its Parts, or the whole Model`,
      );
    }
    return { kind: 'folder', path: p };
  }
  if (file.modelId === null) return { kind: 'stl', path: p, file };
  const owner = conn.select().from(models).where(eq(models.id, file.modelId)).get()!;
  return { kind: 'part', path: p, file, model: owner };
}

/** Resolves and checks a batch. Paths inside another path of the batch are covered by it and dropped. */
async function resolveAll(ctx: LibraryContext, paths: string[]): Promise<Target[]> {
  if (paths.length === 0) throw new DomainError('Nothing to delete');
  const unique = [...new Set(paths)];
  const targets: Target[] = [];
  for (const p of unique) targets.push(await resolve(ctx, p));
  return targets.filter((t) => !targets.some((o) => o !== t && isInside(t.path, o.path)));
}

function stlsIn(conn: Conn, t: Target): FileRow[] {
  if (t.kind === 'stl' || t.kind === 'part') return [t.file];
  return conn
    .select()
    .from(files)
    .where(and(isNull(files.missingSince), at(files.path, t.path)))
    .all();
}

/** Moves Models, Standalone STLs, Parts and plain folders to the Trash. With `preview`, only checks and returns the warnings. */
export async function trashPaths(ctx: LibraryContext, paths: string[], { preview = false } = {}): Promise<string[]> {
  const targets = await resolveAll(ctx, paths);
  for (const t of targets) {
    if (!(await lstat(toAbsolute(ctx.libraryRoot, t.path)).catch(() => null)))
      throw new DomainError(`${t.path} no longer exists`);
  }

  const stls = targets.flatMap((t) => stlsIn(ctx.db, t));
  const bytes = stls.reduce((n, f) => n + f.size, 0);
  const what = targets.length === 1 ? path.posix.basename(targets[0]!.path) : plural(targets.length, 'item');
  // Parts carry no tags or photos of their own; Items do.
  const carries = targets.some((t) => t.kind !== 'part') ? ', with tags and photos' : '';
  const warnings = [
    `${what} (${plural(stls.length, 'STL')}, ${formatBytes(bytes)}) will go to the Trash${carries}. You can restore from the Trash until you clean up.`,
  ];
  if (targets.some((t) => t.kind === 'folder')) {
    warnings.push('Folders go with everything in them, including files that aren’t STLs.');
  }
  for (const t of targets) {
    if (t.kind === 'part')
      warnings.push(
        `${path.posix.basename(t.path)} will leave the Model ${path.posix.basename(t.model.path)} until it’s restored.`,
      );
  }
  if (preview) return warnings;

  for (const t of targets) await trashOne(ctx, t);
  return warnings;
}

async function trashOne(ctx: LibraryContext, t: Target): Promise<void> {
  const storedName = randomUUID();
  const dirAbs = path.join(trashDir(ctx), storedName);
  const fromAbs = toAbsolute(ctx.libraryRoot, t.path);
  const toAbs = path.join(dirAbs, path.posix.basename(t.path));
  const newPath = toRelative(ctx.libraryRoot, toAbs);
  await mkdir(dirAbs, { recursive: true });
  await rename(fromAbs, toAbs);

  try {
    const now = new Date();
    ctx.db.transaction((tx) => {
      const { id } = tx
        .insert(trash)
        .values({
          kind: t.kind,
          originalPath: t.path,
          storedName,
          trashedAt: now,
          modelId: t.kind === 'part' ? t.model.id : null,
          partPath: t.kind === 'part' ? t.path.slice(t.model.path.length + 1) : null,
        })
        .returning({ id: trash.id })
        .get();
      const gone = { missingSince: now, trashId: id };
      // Chosen folder Covers at or inside a trashed folder are forgotten.
      tx.delete(folderCovers)
        .where(or(eq(folderCovers.path, t.path), sql`instr(${folderCovers.path}, ${t.path + '/'}) = 1`))
        .run();
      // A Model's folder, and any Models inside a plain folder, go along.
      if (t.kind === 'set' || t.kind === 'model' || t.kind === 'folder') {
        tx.update(models)
          .set({ ...gone, path: swapped(models.path, t.path, newPath), relinkPath: null })
          .where(and(isNull(models.missingSince), at(models.path, t.path)))
          .run();
      }
      tx.update(files)
        .set({ ...gone, path: swapped(files.path, t.path, newPath) })
        .where(and(isNull(files.missingSince), at(files.path, t.path)))
        .run();
    });
  } catch (err) {
    await rename(toAbs, fromAbs);
    await rm(dirAbs, { recursive: true, force: true });
    throw err;
  }
}

/** `rel` with ` (restored)` (then ` (restored 2)`, …) added before the extension of a file. */
function restoredName(rel: string, isFolder: boolean, n: number): string {
  const ext = isFolder ? '' : path.posix.extname(rel);
  const suffix = n === 1 ? ' (restored)' : ` (restored ${n})`;
  return `${rel.slice(0, rel.length - ext.length)}${suffix}${ext}`;
}

async function freeDestination(ctx: LibraryContext, wanted: string, isFolder: boolean): Promise<string> {
  let candidate = wanted;
  for (let n = 1; await lstat(toAbsolute(ctx.libraryRoot, candidate)).catch(() => null); n++) {
    candidate = restoredName(wanted, isFolder, n);
  }
  return candidate;
}

/** Puts a trash entry back where it was (a Part into its Model's folder, wherever that is now). */
export async function restore(ctx: LibraryContext, trashId: number): Promise<{ path: string; warnings: string[] }> {
  const entry = ctx.db.select().from(trash).where(eq(trash.id, trashId)).get();
  if (!entry) throw new DomainError('That’s no longer in the Trash');

  // A Part whose Model is in the Trash too: bring the Model back first, so
  // the Part returns into it rather than recreating its folder as a plain one.
  const before: string[] = [];
  const ownerBefore =
    entry.modelId === null ? undefined : ctx.db.select().from(models).where(eq(models.id, entry.modelId)).get();
  if (entry.kind === 'part' && ownerBefore?.trashId != null) {
    const model = await restore(ctx, ownerBefore.trashId);
    before.push(`Its Model ${path.posix.basename(model.path)} was restored too.`, ...model.warnings);
  }

  let wanted = entry.originalPath;
  const owner =
    entry.modelId === null ? undefined : ctx.db.select().from(models).where(eq(models.id, entry.modelId)).get();
  if (entry.kind === 'part' && owner && owner.missingSince === null && entry.partPath) {
    wanted = joinPath(owner.path, entry.partPath);
  }
  const isFolder = entry.kind === 'set' || entry.kind === 'model' || entry.kind === 'folder';
  const kinds = new Set(
    ctx.db
      .select({ kind: models.kind })
      .from(models)
      .where(eq(models.trashId, trashId))
      .all()
      .map((r) => r.kind),
  );
  const name = path.posix.basename(wanted);
  if (kinds.size > 0) {
    const around = presentModels(ctx.db).find((m) => isInside(wanted, m.path));
    if (around) {
      const what = kinds.has('set') ? 'Model Sets' : 'Models';
      throw new DomainError(
        `${name} can’t go back inside the Model ${path.posix.basename(around.path)}: Models can’t contain ${what}. Unmark or move ${path.posix.basename(around.path)} first.`,
      );
    }
  }
  if (kinds.has('set')) {
    const around = presentSets(ctx.db).find((x) => isInside(wanted, x.path));
    if (around) {
      throw new DomainError(
        `${name} can’t go back inside the Model Set ${path.posix.basename(around.path)}: Model Sets can’t contain Model Sets. Unmark or move ${path.posix.basename(around.path)} first.`,
      );
    }
  }

  const dest = await freeDestination(ctx, wanted, isFolder);
  const storedAbs = path.join(trashDir(ctx), entry.storedName, path.posix.basename(entry.originalPath));
  const storedRel = toRelative(ctx.libraryRoot, storedAbs);
  if (!(await lstat(storedAbs).catch(() => null)))
    throw new DomainError('The trashed files are gone from the trash folder');
  await mkdir(toAbsolute(ctx.libraryRoot, parentOf(dest)), { recursive: true });
  await rename(storedAbs, toAbsolute(ctx.libraryRoot, dest));
  await rm(path.join(trashDir(ctx), entry.storedName), { recursive: true, force: true });

  ctx.db.transaction((tx) => {
    // Nothing was on disk at `dest`: records there are stale. Free the paths.
    tx.delete(files)
      .where(and(isNull(files.trashId), at(files.path, dest)))
      .run();
    tx.delete(models)
      .where(and(isNull(models.trashId), at(models.path, dest)))
      .run();

    const back = { missingSince: null, trashId: null };
    tx.update(models)
      .set({ ...back, path: swapped(models.path, storedRel, dest) })
      .where(eq(models.trashId, trashId))
      .run();
    const restored = tx
      .update(files)
      .set({ ...back, path: swapped(files.path, storedRel, dest) })
      .where(eq(files.trashId, trashId))
      .returning()
      .all();
    // Where it landed decides whether each STL is a Part or Standalone.
    for (const f of restored) reconcileMembership(tx, f);
    tx.delete(trash).where(eq(trash.id, trashId)).run();
  });

  const warnings = [
    ...before,
    ...(dest === wanted
      ? []
      : [`${path.posix.basename(wanted)} was taken, so it was restored as ${path.posix.basename(dest)}.`]),
  ];
  return { path: dest, warnings };
}

export function listTrash(ctx: LibraryContext): TrashEntry[] {
  const entries = ctx.db.select().from(trash).orderBy(desc(trash.trashedAt), desc(trash.id)).all();
  return entries.map((e) => {
    const stls = ctx.db.select().from(files).where(eq(files.trashId, e.id)).all();
    const largest = [...stls].sort((a, b) => b.size - a.size)[0];
    return {
      id: e.id,
      kind: e.kind,
      name: path.posix.basename(e.originalPath),
      originalPath: e.originalPath,
      modelName:
        e.kind === 'part' && e.partPath ? path.posix.basename(e.originalPath.slice(0, -e.partPath.length - 1)) : null,
      trashedAt: e.trashedAt.getTime(),
      size: stls.reduce((n, f) => n + f.size, 0),
      stlCount: stls.length,
      coverUrl: thumbnailUrl(ctx.dataDir, largest?.hash ?? null),
    };
  });
}

/** What Clean-up would delete, or (unless `preview`) deletes: the Trash, and STLs and Models Missing for too long. */
export async function cleanUp(
  ctx: LibraryContext,
  { preview = false, now = new Date() } = {},
): Promise<CleanupSummary> {
  const cutoff = new Date(now.getTime() - MISSING_DAYS * 24 * 60 * 60 * 1000);
  const longMissingFiles = and(isNull(files.trashId), isNotNull(files.missingSince), lt(files.missingSince, cutoff));
  const longMissingModels = and(
    isNull(models.trashId),
    isNotNull(models.missingSince),
    lt(models.missingSince, cutoff),
  );

  const entries = ctx.db.select().from(trash).all();
  const summary: CleanupSummary = {
    trashEntries: entries.length,
    trashBytes: Number(
      ctx.db
        .select({ n: sum(files.size) })
        .from(files)
        .where(isNotNull(files.trashId))
        .get()?.n ?? 0,
    ),
    missingStls: ctx.db.select({ id: files.id }).from(files).where(longMissingFiles).all().length,
    missingModels: ctx.db.select({ id: models.id }).from(models).where(longMissingModels).all().length,
    missingDays: MISSING_DAYS,
  };
  if (preview) return summary;

  ctx.db.transaction((tx) => {
    // Deleting the entries cascades to their records, Items, tags and photos.
    if (entries.length > 0)
      tx.delete(trash)
        .where(
          inArray(
            trash.id,
            entries.map((e) => e.id),
          ),
        )
        .run();
    tx.delete(files).where(longMissingFiles).run();
    tx.delete(models).where(longMissingModels).run();
    pruneTags(tx);
  });
  for (const e of entries) await rm(path.join(trashDir(ctx), e.storedName), { recursive: true, force: true });
  await clearOrphanPhotos(ctx.db, ctx.dataDir);
  // Folders removed outside the app leave their chosen Covers behind.
  for (const { path: folder } of ctx.db.select({ path: folderCovers.path }).from(folderCovers).all()) {
    if (!(await stat(toAbsolute(ctx.libraryRoot, folder)).catch(() => null))?.isDirectory()) {
      ctx.db.delete(folderCovers).where(eq(folderCovers.path, folder)).run();
    }
  }
  return summary;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}
