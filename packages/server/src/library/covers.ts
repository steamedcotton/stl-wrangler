import type { CoverChoice } from '@stl-wrangler/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { files, items, models, photos } from '../db/schema.js';
import { isDataPath, isImage, type LibraryContext } from './browse.js';
import { DomainError } from './errors.js';
import { isInside, isNormalized, toAbsolute } from './paths.js';

// The Cover the user chose for an Item. Choices can go stale (the Part
// leaves the Model, the image is deleted); a stale choice is ignored and the
// default Cover shows, without changing the record.

type ItemRow = typeof items.$inferSelect;

type CoverFields = Pick<ItemRow, 'coverPhotoId' | 'coverFileId' | 'coverImage'>;
const NONE: CoverFields = { coverPhotoId: null, coverFileId: null, coverImage: null };

async function isFile(abs: string): Promise<boolean> {
  return (await stat(abs).catch(() => null))?.isFile() ?? false;
}

export async function setCover(ctx: LibraryContext, itemId: number, cover: CoverChoice | null): Promise<void> {
  const item = ctx.db.select().from(items).where(eq(items.id, itemId)).get();
  if (!item) throw new DomainError(`No Item with id ${itemId}`);
  const model =
    item.modelId === null ? undefined : ctx.db.select().from(models).where(eq(models.id, item.modelId)).get();

  let fields: CoverFields;
  if (cover === null) {
    fields = NONE;
  } else if (cover.kind === 'photo') {
    const photo = ctx.db
      .select()
      .from(photos)
      .where(and(eq(photos.id, cover.photoId), eq(photos.itemId, itemId)))
      .get();
    if (!photo) throw new DomainError('That photo isn’t one of this Item’s Print Photos');
    fields = { ...NONE, coverPhotoId: photo.id };
  } else if (!model) {
    throw new DomainError('Only a Print Photo can be the Cover of a Standalone STL');
  } else if (cover.kind === 'part') {
    const part = ctx.db
      .select()
      .from(files)
      .where(and(eq(files.id, cover.fileId), eq(files.modelId, model.id), isNull(files.missingSince)))
      .get();
    if (!part) throw new DomainError('That STL isn’t a Part of this Model');
    fields = { ...NONE, coverFileId: part.id };
  } else {
    const p = cover.path;
    if (!isNormalized(p) || !isInside(p, model.path) || isDataPath(p) || !isImage(p)) {
      throw new DomainError('That isn’t an image in this Model’s folder');
    }
    if (!(await isFile(toAbsolute(ctx.libraryRoot, p)))) throw new DomainError(`No image at ${p}`);
    fields = { ...NONE, coverImage: p.slice(model.path.length + 1) };
  }
  ctx.db.update(items).set(fields).where(eq(items.id, itemId)).run();
}

/**
 * The Item's chosen Cover if it still applies. `modelPath` is the Model's
 * folder (null for a Standalone STL); `partIds` its present Parts.
 */
export async function chosenCover(
  ctx: LibraryContext,
  item: ItemRow,
  modelPath: string | null,
  partIds: Set<number>,
): Promise<CoverChoice | null> {
  if (item.coverPhotoId !== null) return { kind: 'photo', photoId: item.coverPhotoId };
  if (modelPath === null) return null;
  if (item.coverFileId !== null)
    return partIds.has(item.coverFileId) ? { kind: 'part', fileId: item.coverFileId } : null;
  if (item.coverImage !== null) {
    const p = path.posix.join(modelPath, item.coverImage);
    return (await isFile(toAbsolute(ctx.libraryRoot, p))) ? { kind: 'image', path: p } : null;
  }
  return null;
}
