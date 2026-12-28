import type {
  FolderImage,
  FolderListing,
  FolderSummary,
  ItemSummary,
  LibraryFile,
  ModelDetail,
  Part,
  StlDetail,
  CoverChoice,
} from '@stl-wrangler/shared';
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR_NAME } from '../config.js';
import type { Db } from '../db/client.js';
import { files, items, itemTags, models, tags } from '../db/schema.js';
import { chosenCover, chosenFolderCover, matchingImage } from './covers.js';
import { isInside, parentOf, toAbsolute } from './paths.js';
import { listPhotos, photoPreviewUrl } from './photos.js';
import { thumbnailUrl } from './thumbnails.js';

// Read side of the library for the browser: folder listings, Model and STL
// details, Covers. Folders come from disk; everything else from the database.

export interface LibraryContext {
  db: Db;
  libraryRoot: string;
  dataDir: string;
}

type FileRow = typeof files.$inferSelect;
type ItemRow = typeof items.$inferSelect;
type ModelRow = typeof models.$inferSelect;

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

export function isImage(p: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(p).toLowerCase());
}

/** True for the app's own data folder and anything in it. */
export function isDataPath(relPath: string): boolean {
  return relPath === DATA_DIR_NAME || isInside(relPath, DATA_DIR_NAME);
}

const join = (folder: string, name: string) => (folder === '' ? name : `${folder}/${name}`);
export const imageUrl = (relPath: string) => `/api/images?path=${encodeURIComponent(relPath)}`;

export function toLibraryFile(dataDir: string, r: FileRow): LibraryFile {
  return {
    id: r.id,
    path: r.path,
    name: path.posix.basename(r.path),
    size: r.size,
    hash: r.hash,
    thumbnailUrl: thumbnailUrl(dataDir, r.hash),
  };
}

/** Files strictly inside `folder`: SQL condition. '' means the whole library. */
const under = (folder: string) => sql`instr(${files.path}, ${folder === '' ? '' : folder + '/'}) = 1`;

const toFolderImage = (p: string): FolderImage => ({ name: path.posix.basename(p), path: p, url: imageUrl(p) });

/** Images in `folder`, shallowest first, then by name. Looks `maxDepth` levels below it. */
async function folderImages(libraryRoot: string, folder: string, maxDepth: number): Promise<string[]> {
  const found: string[] = [];
  let level = [folder];
  for (let depth = 0; depth <= maxDepth && level.length > 0; depth++) {
    const here: string[] = [];
    const next: string[] = [];
    for (const dir of level) {
      const entries = await readdir(toAbsolute(libraryRoot, dir), { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory()) next.push(join(dir, e.name));
        else if (e.isFile() && isImage(e.name)) here.push(join(dir, e.name));
      }
    }
    found.push(...here.sort(byName));
    level = next.sort(byName);
  }
  return found;
}

function tagsByItem(db: Db, itemIds: number[]): Map<number, string[]> {
  const result = new Map<number, string[]>();
  if (itemIds.length === 0) return result;
  const rows = db
    .select({ itemId: itemTags.itemId, name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(inArray(itemTags.itemId, itemIds))
    .all();
  for (const r of rows) result.set(r.itemId, [...(result.get(r.itemId) ?? []), r.name]);
  for (const list of result.values()) list.sort();
  return result;
}

function presentParts(db: Db, modelId: number): FileRow[] {
  return db
    .select()
    .from(files)
    .where(and(eq(files.modelId, modelId), isNull(files.missingSince)))
    .all();
}

/** Largest first; ties broken by path so the choice is predictable. */
function largest(parts: FileRow[]): FileRow | undefined {
  return [...parts].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))[0];
}

/** The URL of a chosen Cover. `parts` are the Model's present Parts (empty for an STL). */
function coverUrlOf(ctx: LibraryContext, cover: CoverChoice, parts: FileRow[]): string | null {
  switch (cover.kind) {
    case 'photo':
      return photoPreviewUrl(ctx.db, cover.photoId);
    case 'part':
      return thumbnailUrl(ctx.dataDir, parts.find((p) => p.id === cover.fileId)?.hash ?? null);
    case 'image':
      return imageUrl(cover.path);
  }
}

async function modelCover(ctx: LibraryContext, m: ModelRow, item: ItemRow, parts: FileRow[]) {
  const cover = await chosenCover(ctx, item, { kind: 'model', folder: m.path }, new Set(parts.map((p) => p.id)));
  const chosenUrl = cover && coverUrlOf(ctx, cover, parts);
  if (chosenUrl) return { cover, coverUrl: chosenUrl };
  // Default: the first image in the folder, else the largest Part's Thumbnail.
  const [image] = await folderImages(ctx.libraryRoot, m.path, 2);
  return {
    cover,
    coverUrl: image !== undefined ? imageUrl(image) : thumbnailUrl(ctx.dataDir, largest(parts)?.hash ?? null),
  };
}

export async function modelSummaries(ctx: LibraryContext, rows: ModelRow[]): Promise<ItemSummary[]> {
  if (rows.length === 0) return [];
  const itemRows = ctx.db
    .select()
    .from(items)
    .where(
      inArray(
        items.modelId,
        rows.map((m) => m.id),
      ),
    )
    .all();
  const itemByModel = new Map(itemRows.map((i) => [i.modelId!, i]));
  const tagMap = tagsByItem(
    ctx.db,
    itemRows.map((i) => i.id),
  );

  return Promise.all(
    rows.map(async (m) => {
      const parts = presentParts(ctx.db, m.id);
      const item = itemByModel.get(m.id)!;
      const id = item.id;
      const { coverUrl } = await modelCover(ctx, m, item, parts);
      return {
        id,
        kind: 'model' as const,
        modelId: m.id,
        fileId: null,
        name: path.posix.basename(m.path),
        path: m.path,
        size: parts.reduce((sum, p) => sum + p.size, 0),
        partCount: parts.length,
        tags: tagMap.get(id) ?? [],
        coverUrl,
      };
    }),
  );
}

/**
 * Names of the images directly in each folder, read once per folder.
 * Summaries of many STLs in the same folder share one readdir.
 */
function imageNamesIn(libraryRoot: string) {
  const cache = new Map<string, Promise<string[]>>();
  return (folder: string) => {
    let names = cache.get(folder);
    if (!names) {
      names = folderImages(libraryRoot, folder, 0).then((paths) => paths.map((p) => path.posix.basename(p)));
      cache.set(folder, names);
    }
    return names;
  };
}

async function stlCover(
  ctx: LibraryContext,
  f: FileRow,
  item: ItemRow,
  imageNames: (folder: string) => Promise<string[]>,
) {
  const cover = await chosenCover(ctx, item, { kind: 'stl', folder: parentOf(f.path) }, new Set());
  const chosenUrl = cover && coverUrlOf(ctx, cover, []);
  if (chosenUrl) return { cover, coverUrl: chosenUrl };
  // Default: an image with the same name beside it, else its Thumbnail.
  const match = matchingImage(f.path, await imageNames(parentOf(f.path)));
  return { cover, coverUrl: match !== null ? imageUrl(match) : thumbnailUrl(ctx.dataDir, f.hash) };
}

export async function stlSummaries(ctx: LibraryContext, rows: FileRow[]): Promise<ItemSummary[]> {
  if (rows.length === 0) return [];
  const itemRows = ctx.db
    .select()
    .from(items)
    .where(
      inArray(
        items.fileId,
        rows.map((f) => f.id),
      ),
    )
    .all();
  const itemByFile = new Map(itemRows.map((i) => [i.fileId!, i]));
  const tagMap = tagsByItem(
    ctx.db,
    itemRows.map((i) => i.id),
  );
  const imageNames = imageNamesIn(ctx.libraryRoot);

  const summaries = await Promise.all(
    rows.map(async (f): Promise<ItemSummary | null> => {
      const item = itemByFile.get(f.id);
      if (item === undefined) return null;
      const { coverUrl } = await stlCover(ctx, f, item, imageNames);
      return {
        id: item.id,
        kind: 'stl',
        modelId: null,
        fileId: f.id,
        name: path.posix.basename(f.path),
        path: f.path,
        size: f.size,
        partCount: 1,
        tags: tagMap.get(item.id) ?? [],
        coverUrl,
      };
    }),
  );
  return summaries.filter((s): s is ItemSummary => s !== null);
}

/** A plain folder's card Cover: the chosen image, else the first image in it or one level down. */
async function folderCoverUrl(ctx: LibraryContext, folder: string): Promise<string | null> {
  const image = (await chosenFolderCover(ctx, folder)) ?? (await folderImages(ctx.libraryRoot, folder, 1))[0];
  return image === undefined ? null : imageUrl(image);
}

/** The present Model at or above `folder`, if any. */
function modelAtOrAbove(db: Db, folder: string): ModelRow | undefined {
  return db
    .select()
    .from(models)
    .where(isNull(models.missingSince))
    .all()
    .find((m) => m.path === folder || isInside(folder, m.path));
}

/** Subfolders and Items directly in `folder`. Null if it isn't a folder in the library. */
export async function listFolder(ctx: LibraryContext, folder: string): Promise<FolderListing | null> {
  if (isDataPath(folder)) return null;
  const abs = toAbsolute(ctx.libraryRoot, folder);
  if (!(await stat(abs).catch(() => null))?.isDirectory()) return null;

  const model = modelAtOrAbove(ctx.db, folder);
  if (model)
    return { path: folder, modelId: model.id, folders: [], items: [], images: [], coverImages: [], cover: null };

  const subfolders = (await readdir(abs, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => join(folder, e.name));
  const modelsHere =
    subfolders.length === 0
      ? []
      : ctx.db
          .select()
          .from(models)
          .where(and(isNull(models.missingSince), inArray(models.path, subfolders)))
          .all();
  const modelPaths = new Set(modelsHere.map((m) => m.path));

  const folders: FolderSummary[] = (
    await Promise.all(
      subfolders
        .filter((p) => !modelPaths.has(p))
        .map(async (p) => ({
          name: path.posix.basename(p),
          path: p,
          stlCount: ctx.db
            .select({ n: count() })
            .from(files)
            .where(and(isNull(files.missingSince), under(p)))
            .get()!.n,
          coverUrl: await folderCoverUrl(ctx, p),
        })),
    )
  ).sort((a, b) => byName(a.name, b.name));

  const prefix = folder === '' ? '' : folder + '/';
  const stlsHere = ctx.db
    .select()
    .from(files)
    .where(
      and(
        isNull(files.missingSince),
        isNull(files.modelId),
        under(folder),
        // Directly in the folder: no further '/' after the prefix.
        sql`instr(substr(${files.path}, length(${prefix}) + 1), '/') = 0`,
      ),
    )
    .all();

  const all = [...(await modelSummaries(ctx, modelsHere)), ...(await stlSummaries(ctx, stlsHere))];
  // The library root has no card, so no Cover.
  const coverImages = folder === '' ? [] : (await folderImages(ctx.libraryRoot, folder, 1)).map(toFolderImage);
  return {
    path: folder,
    modelId: null,
    folders,
    items: all.sort((a, b) => byName(a.name, b.name)),
    images: (await folderImages(ctx.libraryRoot, folder, 0)).map(toFolderImage),
    coverImages,
    cover: folder === '' ? null : await chosenFolderCover(ctx, folder),
  };
}

export async function modelDetail(ctx: LibraryContext, modelId: number): Promise<ModelDetail | null> {
  const model = ctx.db.select().from(models).where(eq(models.id, modelId)).get();
  if (!model || model.missingSince) return null;

  const [item] = await modelSummaries(ctx, [model]);
  const present = presentParts(ctx.db, model.id);
  const itemRow = ctx.db.select().from(items).where(eq(items.modelId, model.id)).get()!;
  const cover = await chosenCover(
    ctx,
    itemRow,
    { kind: 'model', folder: model.path },
    new Set(present.map((p) => p.id)),
  );
  const parts: Part[] = present
    .map((f) => ({ ...toLibraryFile(ctx.dataDir, f), partPath: f.path.slice(model.path.length + 1) }))
    .sort((a, b) => byName(a.partPath, b.partPath));
  const images = (await folderImages(ctx.libraryRoot, model.path, 3)).map(toFolderImage);
  return { item: item!, parts, images, photos: listPhotos(ctx.db, itemRow.id), cover };
}

/** A Standalone STL. Null for a Part (it's shown on its Model's page) or a Missing file. */
export async function stlDetail(ctx: LibraryContext, fileId: number): Promise<StlDetail | null> {
  const file = ctx.db.select().from(files).where(eq(files.id, fileId)).get();
  if (!file || file.missingSince || file.modelId !== null) return null;
  const [item] = await stlSummaries(ctx, [file]);
  if (!item) return null;
  const itemRow = ctx.db.select().from(items).where(eq(items.id, item.id)).get()!;
  const cover = await chosenCover(ctx, itemRow, { kind: 'stl', folder: parentOf(file.path) }, new Set());
  return {
    item,
    file: toLibraryFile(ctx.dataDir, file),
    photos: listPhotos(ctx.db, item.id),
    images: (await folderImages(ctx.libraryRoot, parentOf(file.path), 0)).map(toFolderImage),
    cover,
  };
}
