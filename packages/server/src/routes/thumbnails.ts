import type { ThumbnailJob } from '@stl-wrangler/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createReadStream, existsSync } from 'node:fs';
import { files } from '../db/schema.js';
import type { LibraryContext } from '../library/browse.js';
import type { LibraryEvents } from '../library/events.js';
import { HASH_PATTERN, isPng, missingThumbnails, saveThumbnail, thumbnailPath } from '../library/thumbnails.js';

const MAX_THUMBNAIL_BYTES = 4 * 1024 * 1024;

export async function thumbnailRoutes(app: FastifyInstance, opts: LibraryContext & { events: LibraryEvents }) {
  const { db, dataDir, events } = opts;

  app.addContentTypeParser('image/png', { parseAs: 'buffer', bodyLimit: MAX_THUMBNAIL_BYTES }, (_req, body, done) =>
    done(null, body),
  );

  /** What the browser should render next. `prefer` is the folder being looked at. */
  app.get<{ Querystring: { prefer?: string } }>(
    '/api/thumbnails/missing',
    async (req): Promise<ThumbnailJob[]> => missingThumbnails(db, dataDir, req.query.prefer),
  );

  app.get<{ Params: { hash: string } }>('/api/thumbnails/:hash', async (req, reply) => {
    const { hash } = req.params;
    if (!HASH_PATTERN.test(hash) || !existsSync(thumbnailPath(dataDir, hash))) {
      return reply.code(404).send({ error: 'Not found' });
    }
    // Keyed by content hash, so a Thumbnail never changes.
    return reply
      .type('image/png')
      .header('cache-control', 'public, max-age=31536000, immutable')
      .send(createReadStream(thumbnailPath(dataDir, hash)));
  });

  app.put<{ Params: { hash: string }; Body: Buffer }>('/api/thumbnails/:hash', async (req, reply) => {
    const { hash } = req.params;
    if (!HASH_PATTERN.test(hash) || !db.select({ id: files.id }).from(files).where(eq(files.hash, hash)).get()) {
      return reply.code(404).send({ error: 'No STL has this hash' });
    }
    if (!Buffer.isBuffer(req.body) || !isPng(req.body)) {
      return reply.code(400).send({ error: 'Expected an image/png body' });
    }
    await saveThumbnail(dataDir, hash, req.body);
    events.emit({ type: 'thumbnail', hash });
    return reply.code(204).send();
  });
}
