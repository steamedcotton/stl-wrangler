import type { CoverChoice } from '@stl-wrangler/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { files, folderCovers, items, models, photos } from '../db/schema.js';
import { isImage, type LibraryContext } from './browse.js';
import { DomainError } from './errors.js';
import { isHidden, isInside, isNormalized, parentOf, toAbsolute } from './paths.js';

// Covers the user chose, for Items and for plain folders. Choices can go stale
// (the Part leaves the Model, the image is deleted or the STL moves away from
// it); a stale choice is ignored and the default Cover shows, without changing
// the record.

type ItemRow = typeof items.$inferSelect;

type CoverFields = Pick<ItemRow, 'coverPhotoId' | 'coverFileId' | 'coverImage' | 'coverModelId'>;
const NONE: CoverFields = { coverPhotoId: null, coverFileId: null, coverImage: null, coverModelId: null };

/**
 * Where an Item's images live: a Model's or Set's folder (any depth), or a
 * Standalone STL's own folder (directly).
 */
export type CoverOwner =
  { kind: 'model'; folder: string } | { kind: 'set'; folder: string } | { kind: 'stl'; folder: string };

async function isFile(abs: string): Promise<boolean> {
  return (await stat(abs).catch(() => null))?.isFile() ?? false;
}

/** True if library path `p` is an image `owner` may use. Doesn't check the disk. */
function imageBelongs(p: string, owner: CoverOwner): boolean {
  if (!isNormalized(p) || isHidden(p) || !isImage(p)) return false;
  return owner.kind === 'stl' ? parentOf(p) === owner.folder : isInside(p, owner.folder);
}

const joinTo = (folder: string, rel: string) => (folder === '' ? rel : path.posix.join(folder, rel));

export async function setCover(ctx: LibraryContext, itemId: number, cover: CoverChoice | null): Promise<void> {
  const item = ctx.db.select().from(items).where(eq(items.id, itemId)).get();
  if (!item) throw new DomainError(`No Item with id ${itemId}`);
  const model =
    item.modelId === null ? undefined : ctx.db.select().from(models).where(eq(models.id, item.modelId)).get();
  const file = item.fileId === null ? undefined : ctx.db.select().from(files).where(eq(files.id, item.fileId)).get();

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
  } else if (cover.kind === 'model') {
    if (model?.kind !== 'set') throw new DomainError('Only a Model Set can use one of its Models as its Cover');
    const inner = ctx.db
      .select()
      .from(models)
      .where(and(eq(models.id, cover.modelId), eq(models.kind, 'model'), isNull(models.missingSince)))
      .get();
    if (!inner || !isInside(inner.path, model.path)) throw new DomainError('That Model isn’t in this Model Set');
    fields = { ...NONE, coverModelId: inner.id };
  } else if (cover.kind === 'part') {
    if (model?.kind !== 'model') throw new DomainError('Only a Model can use one of its Parts as its Cover');
    const part = ctx.db
      .select()
      .from(files)
      .where(and(eq(files.id, cover.fileId), eq(files.modelId, model.id), isNull(files.missingSince)))
      .get();
    if (!part) throw new DomainError('That STL isn’t a Part of this Model');
    fields = { ...NONE, coverFileId: part.id };
  } else {
    const owner: CoverOwner | undefined = model
      ? { kind: model.kind, folder: model.path }
      : file && { kind: 'stl', folder: parentOf(file.path) };
    if (!owner) throw new DomainError(`No Item with id ${itemId}`);
    if (!imageBelongs(cover.path, owner)) {
      throw new DomainError(
        owner.kind === 'stl'
          ? 'That isn’t an image in this STL’s folder'
          : `That isn’t an image in this ${owner.kind === 'set' ? 'Model Set' : 'Model'}’s folder`,
      );
    }
    if (!(await isFile(toAbsolute(ctx.libraryRoot, cover.path)))) throw new DomainError(`No image at ${cover.path}`);
    fields = { ...NONE, coverImage: owner.folder === '' ? cover.path : cover.path.slice(owner.folder.length + 1) };
  }
  ctx.db.update(items).set(fields).where(eq(items.id, itemId)).run();
}

/** The Item's chosen Cover if it still applies. `partIds` are a Model's present Parts. */
export async function chosenCover(
  ctx: LibraryContext,
  item: ItemRow,
  owner: CoverOwner,
  partIds: Set<number>,
): Promise<CoverChoice | null> {
  if (item.coverPhotoId !== null) return { kind: 'photo', photoId: item.coverPhotoId };
  if (item.coverModelId !== null) {
    if (owner.kind !== 'set') return null;
    const inner = ctx.db.select().from(models).where(eq(models.id, item.coverModelId)).get();
    // A Model that left the Set, or is Missing, no longer applies.
    return inner && inner.missingSince === null && isInside(inner.path, owner.folder)
      ? { kind: 'model', modelId: inner.id }
      : null;
  }
  if (item.coverFileId !== null) {
    return owner.kind === 'model' && partIds.has(item.coverFileId) ? { kind: 'part', fileId: item.coverFileId } : null;
  }
  if (item.coverImage !== null) {
    const p = joinTo(owner.folder, item.coverImage);
    return imageBelongs(p, owner) && (await isFile(toAbsolute(ctx.libraryRoot, p))) ? { kind: 'image', path: p } : null;
  }
  return null;
}

/**
 * The default image Cover of a Standalone STL: an image in the same folder
 * with the same name, ignoring extension and case (`orc.jpg` for `Orc.stl`).
 * `imageNames` are the names of the images in that folder.
 */
export function matchingImage(stlPath: string, imageNames: string[]): string | null {
  const stem = (name: string) => name.slice(0, name.length - path.posix.extname(name).length).toLowerCase();
  const want = stem(path.posix.basename(stlPath));
  const match = imageNames.filter((n) => stem(n) === want).sort()[0];
  return match === undefined ? null : joinTo(parentOf(stlPath), match);
}

// ---------------------------------------------------------------- folders

/** True if `image` may be the Cover of plain folder `folder`: in it, or one level down. */
function folderImageBelongs(image: string, folder: string): boolean {
  if (!isNormalized(image) || isHidden(image) || !isImage(image) || !isInside(image, folder)) return false;
  const rel = folder === '' ? image : image.slice(folder.length + 1);
  return rel.split('/').length <= 2;
}

export async function setFolderCover(ctx: LibraryContext, folder: string, image: string | null): Promise<void> {
  if (!isNormalized(folder) || folder === '' || isHidden(folder))
    throw new DomainError(`Not a usable folder: ${folder}`);
  if (!(await stat(toAbsolute(ctx.libraryRoot, folder)).catch(() => null))?.isDirectory()) {
    throw new DomainError(`Not a folder: ${folder}`);
  }
  const model = ctx.db
    .select()
    .from(models)
    .where(isNull(models.missingSince))
    .all()
    .find((m) => m.path === folder || isInside(folder, m.path));
  if (model) {
    throw new DomainError(
      model.path === folder
        ? 'This folder is a Model: choose its Cover on the Model’s page'
        : 'Folders inside a Model have no card',
    );
  }
  if (image === null) {
    ctx.db.delete(folderCovers).where(eq(folderCovers.path, folder)).run();
    return;
  }
  if (!folderImageBelongs(image, folder)) throw new DomainError('That isn’t an image in this folder or one level down');
  if (!(await isFile(toAbsolute(ctx.libraryRoot, image)))) throw new DomainError(`No image at ${image}`);
  const rel = image.slice(folder.length + 1);
  ctx.db
    .insert(folderCovers)
    .values({ path: folder, image: rel })
    .onConflictDoUpdate({ target: folderCovers.path, set: { image: rel } })
    .run();
}

/** The image chosen as `folder`'s Cover (library path), if it still applies. */
export async function chosenFolderCover(ctx: LibraryContext, folder: string): Promise<string | null> {
  const row = ctx.db.select().from(folderCovers).where(eq(folderCovers.path, folder)).get();
  if (!row) return null;
  const image = joinTo(folder, row.image);
  return folderImageBelongs(image, folder) && (await isFile(toAbsolute(ctx.libraryRoot, image))) ? image : null;
}
