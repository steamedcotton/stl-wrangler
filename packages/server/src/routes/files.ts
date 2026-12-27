import type { DuplicateGroup, LibraryFile } from '@stl-wrangler/shared';
import { asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/client.js';
import { files } from '../db/schema.js';
import { findDuplicates } from '../library/duplicates.js';
import { toAbsolute } from '../library/paths.js';

export interface FilesRouteOptions {
  db: Db;
  libraryRoot: string;
  dataDir: string;
}

/** Thumbnails are keyed by content hash, so moving a file never invalidates one. */
export function thumbnailPath(dataDir: string, hash: string): string {
  return path.join(dataDir, 'thumbnails', `${hash}.png`);
}

function toLibraryFile(dataDir: string, r: typeof files.$inferSelect): LibraryFile {
  return {
    id: r.id,
    path: r.path,
    name: path.posix.basename(r.path),
    size: r.size,
    hash: r.hash,
    hasThumbnail: r.hash !== null && existsSync(thumbnailPath(dataDir, r.hash)),
  };
}

export async function filesRoutes(app: FastifyInstance, opts: FilesRouteOptions) {
  const { db, libraryRoot, dataDir } = opts;

  app.get('/api/files', async (): Promise<LibraryFile[]> => {
    const rows = db.select().from(files).where(isNull(files.missingSince)).orderBy(asc(files.path)).all();
    return rows.map((r) => toLibraryFile(dataDir, r));
  });

  app.get('/api/duplicates', async (): Promise<DuplicateGroup[]> =>
    findDuplicates(db).map((g) => ({ hash: g.hash, files: g.files.map((r) => toLibraryFile(dataDir, r)) })),
  );

  app.get<{ Params: { id: string } }>('/api/files/:id/content', async (req, reply) => {
    const row = db.select().from(files).where(eq(files.id, Number(req.params.id))).get();
    if (!row || row.missingSince) return reply.code(404).send({ error: 'Not found' });
    return reply.type('model/stl').send(createReadStream(toAbsolute(libraryRoot, row.path)));
  });
}
