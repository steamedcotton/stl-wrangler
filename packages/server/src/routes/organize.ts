import type {
  CreateFolderRequest,
  CreateFolderResult,
  MarkModelsRequest,
  MarkSetRequest,
  MoveRequest,
  OperationResult,
  RenameRequest,
  UnmarkModelRequest,
} from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import type { LibraryContext } from '../library/browse.js';
import type { LibraryEvents } from '../library/events.js';
import { createFolder, markModels, markSetOp, moveInto, renamePath, unmark, unmarkSetOp } from '../library/organize.js';
import { clearOrphanPhotos } from '../library/photos.js';

const text = { type: 'string', maxLength: 4096 } as const;
const preview = { type: 'boolean' } as const;
const body = (required: string[], properties: Record<string, unknown>) => ({
  body: { type: 'object', required, additionalProperties: false, properties },
});

export async function organizeRoutes(app: FastifyInstance, opts: LibraryContext & { events: LibraryEvents }) {
  const { events, ...ctx } = opts;
  const changed = (isPreview: boolean | undefined) => {
    if (!isPreview) events.emit({ type: 'changed' });
  };

  app.post<{ Body: CreateFolderRequest }>(
    '/api/folders',
    { schema: body(['parent', 'name'], { parent: text, name: text }) },
    async (req, reply): Promise<CreateFolderResult> => {
      const created = await createFolder(ctx, req.body.parent, req.body.name);
      changed(false);
      return reply.code(201).send({ path: created });
    },
  );

  app.post<{ Body: MoveRequest }>(
    '/api/move',
    {
      schema: body(['paths', 'to'], {
        paths: { type: 'array', items: text, minItems: 1, maxItems: 10_000 },
        to: text,
        preview,
      }),
    },
    async (req): Promise<OperationResult> => {
      const warnings = await moveInto(ctx, req.body.paths, req.body.to, { preview: req.body.preview });
      changed(req.body.preview);
      return { warnings };
    },
  );

  app.post<{ Body: RenameRequest }>(
    '/api/rename',
    { schema: body(['path', 'name'], { path: text, name: text, preview }) },
    async (req): Promise<OperationResult> => {
      const warnings = await renamePath(ctx, req.body.path, req.body.name, { preview: req.body.preview });
      changed(req.body.preview);
      return { warnings };
    },
  );

  app.post<{ Body: MarkModelsRequest }>(
    '/api/models',
    { schema: body(['folders'], { folders: { type: 'array', items: text, minItems: 1, maxItems: 10_000 }, preview }) },
    async (req): Promise<OperationResult> => {
      const warnings = markModels(ctx, req.body.folders, { preview: req.body.preview });
      changed(req.body.preview);
      return { warnings };
    },
  );

  app.post<{ Params: { id: string }; Body: UnmarkModelRequest }>(
    '/api/models/:id/unmark',
    { schema: body([], { preview }) },
    async (req): Promise<OperationResult> => {
      const warnings = unmark(ctx, Number(req.params.id), { preview: req.body.preview });
      changed(req.body.preview);
      return { warnings };
    },
  );

  app.post<{ Body: MarkSetRequest }>(
    '/api/sets',
    { schema: body(['folder'], { folder: text, preview }) },
    async (req): Promise<OperationResult> => {
      const warnings = markSetOp(ctx, req.body.folder, { preview: req.body.preview });
      changed(req.body.preview);
      return { warnings };
    },
  );

  app.post<{ Params: { id: string }; Body: UnmarkModelRequest }>(
    '/api/sets/:id/unmark',
    { schema: body([], { preview }) },
    async (req): Promise<OperationResult> => {
      const warnings = unmarkSetOp(ctx, Number(req.params.id), { preview: req.body.preview });
      // The Set's Print Photos are gone from the database; remove their files.
      if (!req.body.preview) await clearOrphanPhotos(ctx.db, ctx.dataDir);
      changed(req.body.preview);
      return { warnings };
    },
  );
}
