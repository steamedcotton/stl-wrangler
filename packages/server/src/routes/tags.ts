import type { TagCount, TagItemsRequest, TagItemsResult } from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import type { LibraryContext } from '../library/browse.js';
import type { LibraryEvents } from '../library/events.js';
import { listTags, tagItems } from '../library/tags.js';

const tagList = { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 100 } as const;

export async function tagRoutes(app: FastifyInstance, opts: LibraryContext & { events: LibraryEvents }) {
  app.get('/api/tags', async (): Promise<TagCount[]> => listTags(opts.db));

  app.post<{ Body: TagItemsRequest }>(
    '/api/items/tags',
    {
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            items: { type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 10_000 },
            add: tagList,
            remove: tagList,
          },
        },
      },
    },
    async (req): Promise<TagItemsResult> => {
      const result = tagItems(opts.db, req.body.items, { add: req.body.add, remove: req.body.remove });
      opts.events.emit({ type: 'changed' });
      return { items: result };
    },
  );
}
