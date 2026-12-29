import type { FolderListing, ModelDetail, SearchResponse, SetDetail, StlDetail } from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import {
  isDataPath,
  isImage,
  listFolder,
  modelDetail,
  setDetail,
  stlDetail,
  type LibraryContext,
} from '../library/browse.js';
import { toAbsolute } from '../library/paths.js';
import { searchItems } from '../library/search.js';

const IMAGE_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export async function browseRoutes(app: FastifyInstance, ctx: LibraryContext) {
  app.get<{ Querystring: { path?: string } }>('/api/folders', async (req, reply): Promise<FolderListing> => {
    const listing = await listFolder(ctx, req.query.path ?? '');
    return listing ?? reply.code(404).send({ error: 'Not a folder' });
  });

  app.get<{ Params: { id: string } }>('/api/models/:id', async (req, reply): Promise<ModelDetail> => {
    const detail = await modelDetail(ctx, Number(req.params.id));
    return detail ?? reply.code(404).send({ error: 'Not found' });
  });

  app.get<{ Params: { id: string } }>('/api/sets/:id', async (req, reply): Promise<SetDetail> => {
    const detail = await setDetail(ctx, Number(req.params.id));
    return detail ?? reply.code(404).send({ error: 'Not found' });
  });

  app.get<{ Params: { id: string } }>('/api/stls/:id', async (req, reply): Promise<StlDetail> => {
    const detail = await stlDetail(ctx, Number(req.params.id));
    return detail ?? reply.code(404).send({ error: 'Not found' });
  });

  /** All Items when `q` is empty, else search results. One page at a time. */
  app.get<{ Querystring: { q?: string; offset?: string; limit?: string } }>(
    '/api/items',
    async (req): Promise<SearchResponse> => {
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 60));
      return searchItems(ctx, req.query.q ?? '', { offset, limit });
    },
  );

  /** Image files inside the library, such as the renders that come with a downloaded Model. */
  app.get<{ Querystring: { path?: string } }>('/api/images', async (req, reply) => {
    const rel = req.query.path ?? '';
    if (!isImage(rel) || isDataPath(rel)) return reply.code(404).send({ error: 'Not found' });
    const abs = toAbsolute(ctx.libraryRoot, rel);
    if (!(await stat(abs).catch(() => null))?.isFile()) return reply.code(404).send({ error: 'Not found' });
    return reply.type(IMAGE_TYPES[path.extname(rel).toLowerCase()]!).send(createReadStream(abs));
  });
}
