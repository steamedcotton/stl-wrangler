import type { DuplicateGroup, LibraryFile } from '@stl-wrangler/shared';
import { asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { files } from '../db/schema.js';
import { toLibraryFile, type LibraryContext } from '../library/browse.js';
import { findDuplicates } from '../library/duplicates.js';
import { toAbsolute } from '../library/paths.js';

export async function filesRoutes(app: FastifyInstance, ctx: LibraryContext) {
  const { db, libraryRoot, dataDir } = ctx;

  app.get('/api/files', async (): Promise<LibraryFile[]> => {
    const rows = db.select().from(files).where(isNull(files.missingSince)).orderBy(asc(files.path)).all();
    return rows.map((r) => toLibraryFile(dataDir, r));
  });

  app.get<{ Params: { id: string } }>('/api/files/:id/content', async (req, reply) => {
    const row = db
      .select()
      .from(files)
      .where(eq(files.id, Number(req.params.id)))
      .get();
    if (!row || row.missingSince) return reply.code(404).send({ error: 'Not found' });
    return reply.type('model/stl').send(createReadStream(toAbsolute(libraryRoot, row.path)));
  });

  app.get('/api/duplicates', async (): Promise<DuplicateGroup[]> =>
    findDuplicates(db).map((g) => ({ hash: g.hash, files: g.files.map((r) => toLibraryFile(dataDir, r)) })),
  );
}
