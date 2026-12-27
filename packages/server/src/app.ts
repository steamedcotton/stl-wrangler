import type { HealthResponse } from '@stl-wrangler/shared';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Db } from './db/client.js';
import { filesRoutes } from './routes/files.js';

export interface AppOptions {
  db: Db;
  libraryRoot: string;
  dataDir: string;
  logger?: boolean;
}

// The built frontend. In dev, Vite serves the frontend and proxies /api here.
const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Builds the Fastify app without listening, so tests can use `app.inject()`. */
export async function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false });

  app.get('/api/health', async (): Promise<HealthResponse> => ({ ok: true, libraryRoot: opts.libraryRoot }));
  await app.register(filesRoutes, opts);

  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
  }

  return app;
}
