import type { HealthResponse } from '@stl-wrangler/shared';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from './db/client.js';
import { DomainError } from './library/errors.js';
import { LibraryEvents } from './library/events.js';
import { Uploads } from './library/uploads.js';
import { clearOrphanPhotos } from './library/photos.js';
import { browseRoutes } from './routes/browse.js';
import { eventRoutes } from './routes/events.js';
import { filesRoutes } from './routes/files.js';
import { organizeRoutes } from './routes/organize.js';
import { tagRoutes } from './routes/tags.js';
import { thumbnailRoutes } from './routes/thumbnails.js';
import { uploadRoutes } from './routes/uploads.js';
import { printRoutes } from './routes/prints.js';
import { trashRoutes } from './routes/trash.js';

export interface AppOptions {
  db: Db;
  libraryRoot: string;
  dataDir: string;
  /** Shared with the watcher, so changes on disk reach open tabs. */
  events?: LibraryEvents;
  logger?: boolean;
}

// The built frontend. In dev, Vite serves the frontend and proxies /api here.
const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Builds the Fastify app without listening, so tests can use `app.inject()`. */
export async function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false });
  const ctx = { db: opts.db, libraryRoot: opts.libraryRoot, dataDir: opts.dataDir };
  const events = opts.events ?? new LibraryEvents();

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof DomainError) return reply.code(400).send({ error: err.message });
    return reply.send(err);
  });

  app.get('/api/health', async (): Promise<HealthResponse> => ({ ok: true, libraryRoot: opts.libraryRoot }));
  await app.register(filesRoutes, ctx);
  await app.register(browseRoutes, ctx);
  await app.register(thumbnailRoutes, { ...ctx, events });
  await app.register(organizeRoutes, { ...ctx, events });
  await app.register(tagRoutes, { ...ctx, events });
  const uploads = new Uploads(ctx);
  await uploads.clearStaging();
  await app.register(uploadRoutes, { ...ctx, events, uploads });
  await clearOrphanPhotos(ctx.db, ctx.dataDir);
  await app.register(printRoutes, { ...ctx, events });
  await app.register(trashRoutes, { ...ctx, events });
  await app.register(eventRoutes, { events });

  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
  }

  return app;
}
