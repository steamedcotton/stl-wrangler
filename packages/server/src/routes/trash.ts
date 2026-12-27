import type { CleanupSummary, OperationResult, RestoreResult, TrashEntry, TrashRequest } from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import type { LibraryContext } from '../library/browse.js';
import type { LibraryEvents } from '../library/events.js';
import { cleanUp, listTrash, restore, trashPaths } from '../library/trash.js';

const text = { type: 'string', maxLength: 4096 } as const;

export async function trashRoutes(app: FastifyInstance, opts: LibraryContext & { events: LibraryEvents }) {
  const { events, ...ctx } = opts;
  const changed = () => events.emit({ type: 'changed' });

  app.get('/api/trash', async (): Promise<TrashEntry[]> => listTrash(ctx));

  app.post<{ Body: TrashRequest }>(
    '/api/trash',
    {
      schema: {
        body: {
          type: 'object',
          required: ['paths'],
          additionalProperties: false,
          properties: {
            paths: { type: 'array', items: text, minItems: 1, maxItems: 10_000 },
            preview: { type: 'boolean' },
          },
        },
      },
    },
    async (req): Promise<OperationResult> => {
      const warnings = await trashPaths(ctx, req.body.paths, { preview: req.body.preview });
      if (!req.body.preview) changed();
      return { warnings };
    },
  );

  app.post<{ Params: { id: number } }>(
    '/api/trash/:id/restore',
    { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } } } },
    async (req): Promise<RestoreResult> => {
      const result = await restore(ctx, req.params.id);
      changed();
      return result;
    },
  );

  app.get('/api/cleanup', async (): Promise<CleanupSummary> => cleanUp(ctx, { preview: true }));

  app.post('/api/cleanup', async (): Promise<CleanupSummary> => {
    const result = await cleanUp(ctx);
    changed();
    return result;
  });
}
