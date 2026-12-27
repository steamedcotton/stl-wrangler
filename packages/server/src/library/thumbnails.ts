import type { ThumbnailJob } from '@stl-wrangler/shared';
import { and, isNotNull, isNull, min } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Conn } from '../db/client.js';
import { files } from '../db/schema.js';
import { isInside } from './paths.js';

// Thumbnails are rendered in the browser and cached here, keyed by content
// hash: moving a file never invalidates one, and Duplicates share one.

export const HASH_PATTERN = /^[0-9a-f]{16}$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function thumbnailPath(dataDir: string, hash: string): string {
  return path.join(dataDir, 'thumbnails', `${hash}.png`);
}

export function thumbnailUrl(dataDir: string, hash: string | null): string | null {
  return hash !== null && existsSync(thumbnailPath(dataDir, hash)) ? `/api/thumbnails/${hash}` : null;
}

/**
 * One job per distinct hash of a present STL that has no Thumbnail. Jobs for
 * STLs in or under `prefer` (the folder the user is looking at) come first.
 */
export function missingThumbnails(conn: Conn, dataDir: string, prefer?: string): ThumbnailJob[] {
  const rows = conn
    .select({ hash: files.hash, fileId: min(files.id), path: min(files.path) })
    .from(files)
    .where(and(isNull(files.missingSince), isNotNull(files.hash)))
    .groupBy(files.hash)
    .all()
    .filter((r) => !existsSync(thumbnailPath(dataDir, r.hash!)));

  const preferred = (p: string) => prefer !== undefined && isInside(p, prefer);
  rows.sort((a, b) => Number(preferred(b.path!)) - Number(preferred(a.path!)) || a.path!.localeCompare(b.path!));
  return rows.map((r) => ({ hash: r.hash!, fileId: r.fileId! }));
}

export function isPng(data: Buffer): boolean {
  return data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

/** Writes a Thumbnail atomically, so a half-written PNG is never served. */
export async function saveThumbnail(dataDir: string, hash: string, png: Buffer): Promise<void> {
  const dest = thumbnailPath(dataDir, hash);
  await mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  await writeFile(tmp, png);
  await rename(tmp, dest);
}
