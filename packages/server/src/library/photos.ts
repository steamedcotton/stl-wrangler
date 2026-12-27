import type { PrintPhoto } from '@stl-wrangler/shared';
import { desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Conn, Db } from '../db/client.js';
import { items, photos } from '../db/schema.js';
import type { LibraryContext } from './browse.js';
import { DomainError } from './errors.js';

// Print Photos: pictures of real-world prints, stored in <dataDir>/photos/
// under random names. The browser sends a smaller preview it rendered
// alongside each photo, as with Thumbnails; there's no server-side resizing.

type PhotoRow = typeof photos.$inferSelect;

export const photosDir = (dataDir: string) => path.join(dataDir, 'photos');

const TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
} as const;
type ImageType = keyof typeof TYPES;

/** Identifies an image by its first bytes. HEIC is refused: most browsers can't show it. */
export function detectImage(head: Buffer): ImageType {
  const ascii = (from: number, to: number) => head.subarray(from, to).toString('latin1');
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpg';
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 4) === 'GIF8') return 'gif';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (['heic', 'heix', 'hevc', 'mif1', 'msf1'].includes(brand)) {
      throw new DomainError('HEIC photos can’t be shown in a browser. Export the photo as JPEG and add that.');
    }
  }
  throw new DomainError('That isn’t a photo this app can show (JPEG, PNG, WebP, GIF or AVIF)');
}

export const mimeOf = (storedName: string) =>
  TYPES[path.extname(storedName).slice(1) as ImageType] ?? 'application/octet-stream';

const photoUrl = (r: Pick<PhotoRow, 'id'>) => `/api/photos/${r.id}`;
const previewUrl = (r: Pick<PhotoRow, 'id' | 'previewName'>) =>
  r.previewName ? `${photoUrl(r)}?size=preview` : photoUrl(r);

/** The URL to show a photo at card size, or null if there's no such photo. */
export function photoPreviewUrl(conn: Conn, photoId: number): string | null {
  const row = conn
    .select({ id: photos.id, previewName: photos.previewName })
    .from(photos)
    .where(eq(photos.id, photoId))
    .get();
  return row ? previewUrl(row) : null;
}

export function toPrintPhoto(r: PhotoRow): PrintPhoto {
  return {
    id: r.id,
    url: photoUrl(r),
    previewUrl: previewUrl(r),
    originalName: r.originalName,
    createdAt: r.createdAt.getTime(),
  };
}

/** An Item's Print Photos, newest first. */
export function listPhotos(conn: Conn, itemId: number): PrintPhoto[] {
  return conn
    .select()
    .from(photos)
    .where(eq(photos.itemId, itemId))
    .orderBy(desc(photos.createdAt), desc(photos.id))
    .all()
    .map(toPrintPhoto);
}

async function readHead(abs: string): Promise<Buffer> {
  const fh = await open(abs, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export interface IncomingPhoto {
  photo: Readable;
  originalName: string | null;
}

/**
 * Collects a photo (and optionally its preview) from an upload. Streams go
 * to temporary files first; nothing is recorded until `save()`.
 */
export class PhotoUpload {
  private readonly id = randomUUID();
  private photo: { tmp: string; type: ImageType; originalName: string | null } | null = null;
  private preview: { tmp: string; type: ImageType } | null = null;

  constructor(private readonly ctx: LibraryContext) {}

  private async receive(stream: Readable, suffix: string): Promise<{ tmp: string; type: ImageType }> {
    const dir = photosDir(this.ctx.dataDir);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `${this.id}${suffix}.tmp`);
    try {
      await pipeline(stream, createWriteStream(tmp));
      return { tmp, type: detectImage(await readHead(tmp)) };
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  async addPhoto(stream: Readable, originalName: string | null): Promise<void> {
    if (this.photo) throw new DomainError('Send one photo per request');
    this.photo = { ...(await this.receive(stream, '')), originalName };
  }

  async addPreview(stream: Readable): Promise<void> {
    if (this.preview) throw new DomainError('Send one preview per request');
    this.preview = await this.receive(stream, '.preview');
  }

  /** Moves the files into place and records the photo on `itemId`. */
  async save(itemId: number): Promise<PrintPhoto> {
    if (!this.photo) throw new DomainError('No photo was sent');
    if (!this.ctx.db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).get()) {
      throw new DomainError(`No Item with id ${itemId}`);
    }
    const dir = photosDir(this.ctx.dataDir);
    const storedName = `${this.id}.${this.photo.type}`;
    const originalName = this.photo.originalName?.slice(0, 255) ?? null;
    const previewName = this.preview ? `${this.id}.preview.${this.preview.type}` : null;
    await rename(this.photo.tmp, path.join(dir, storedName));
    if (this.preview && previewName) await rename(this.preview.tmp, path.join(dir, previewName));
    this.photo = this.preview = null;

    const row = this.ctx.db
      .insert(photos)
      .values({ itemId, storedName, previewName, originalName, createdAt: new Date() })
      .returning()
      .get();
    return toPrintPhoto(row);
  }

  /** Deletes whatever was received but not saved. */
  async discard(): Promise<void> {
    for (const f of [this.photo, this.preview]) if (f) await rm(f.tmp, { force: true });
  }
}

/** Deletes a Print Photo and its files. A Cover showing it falls back to the default. */
export async function deletePhoto(ctx: LibraryContext, photoId: number): Promise<void> {
  const row = ctx.db.delete(photos).where(eq(photos.id, photoId)).returning().get();
  if (!row) throw new DomainError(`No photo with id ${photoId}`);
  await removePhotoFiles(ctx.dataDir, row);
}

async function removePhotoFiles(dataDir: string, row: Pick<PhotoRow, 'storedName' | 'previewName'>): Promise<void> {
  for (const name of [row.storedName, row.previewName]) {
    if (name) await rm(path.join(photosDir(dataDir), name), { force: true });
  }
}

/** The file to serve for a photo, or null if there's no such photo. */
export function photoFile(db: Db, dataDir: string, photoId: number, size: 'full' | 'preview') {
  const row = db.select().from(photos).where(eq(photos.id, photoId)).get();
  if (!row) return null;
  const name = size === 'preview' && row.previewName ? row.previewName : row.storedName;
  return { abs: path.join(photosDir(dataDir), name), mime: mimeOf(name) };
}

/**
 * Deletes photo files no record points to: unfinished uploads, and photos
 * of Items whose records were deleted. Run on start.
 */
export async function clearOrphanPhotos(db: Db, dataDir: string): Promise<void> {
  const names = await readdir(photosDir(dataDir)).catch(() => [] as string[]);
  if (names.length === 0) return;
  const known = new Set(
    db
      .select({ s: photos.storedName, p: photos.previewName })
      .from(photos)
      .all()
      .flatMap((r) => [r.s, r.p ?? '']),
  );
  for (const name of names) {
    if (!known.has(name)) await rm(path.join(photosDir(dataDir), name), { force: true });
  }
}
