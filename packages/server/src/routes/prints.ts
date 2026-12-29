import fastifyMultipart from '@fastify/multipart';
import type { PrintPhoto, SetCoverRequest, SetFolderCoverRequest } from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import type { LibraryContext } from '../library/browse.js';
import { setCover, setFolderCover } from '../library/covers.js';
import type { LibraryEvents } from '../library/events.js';
import { deletePhoto, PhotoUpload, photoFile } from '../library/photos.js';

const MAX_PHOTO_BYTES = 200 * 1024 ** 2;

const idParam = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

const coverChoice = {
  oneOf: [
    { type: 'null' },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'modelId'],
      properties: { kind: { const: 'model' }, modelId: { type: 'integer' } },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'photoId'],
      properties: { kind: { const: 'photo' }, photoId: { type: 'integer' } },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'fileId'],
      properties: { kind: { const: 'part' }, fileId: { type: 'integer' } },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'path'],
      properties: { kind: { const: 'image' }, path: { type: 'string', maxLength: 4096 } },
    },
  ],
} as const;

/** Print Photos and Covers. */
export async function printRoutes(app: FastifyInstance, opts: LibraryContext & { events: LibraryEvents }) {
  const { events, ...ctx } = opts;
  await app.register(fastifyMultipart, { limits: { fileSize: MAX_PHOTO_BYTES, files: 2, fields: 0 } });

  // Multipart parts: `photo` (required) and `preview` (optional, rendered by the browser).
  app.post<{ Params: { id: number } }>(
    '/api/items/:id/photos',
    { schema: { params: idParam } },
    async (req, reply): Promise<PrintPhoto> => {
      const upload = new PhotoUpload(ctx);
      try {
        for await (const part of req.parts()) {
          if (part.type !== 'file') continue;
          if (part.fieldname === 'photo') await upload.addPhoto(part.file, part.filename || null);
          else if (part.fieldname === 'preview') await upload.addPreview(part.file);
          else part.file.resume();
        }
        const photo = await upload.save(req.params.id);
        events.emit({ type: 'changed' });
        reply.code(201);
        return photo;
      } finally {
        await upload.discard();
      }
    },
  );

  app.get<{ Params: { id: number }; Querystring: { size?: 'full' | 'preview' } }>(
    '/api/photos/:id',
    {
      schema: {
        params: idParam,
        querystring: { type: 'object', properties: { size: { enum: ['full', 'preview'] } } },
      },
    },
    async (req, reply) => {
      const file = photoFile(ctx.db, ctx.dataDir, req.params.id, req.query.size ?? 'full');
      if (!file) return reply.code(404).send({ error: 'No such photo' });
      // A photo's id always means the same image, so it can be cached for good.
      return reply
        .type(file.mime)
        .header('cache-control', 'private, max-age=31536000, immutable')
        .header('x-content-type-options', 'nosniff')
        .send(createReadStream(file.abs));
    },
  );

  app.delete<{ Params: { id: number } }>('/api/photos/:id', { schema: { params: idParam } }, async (req, reply) => {
    await deletePhoto(ctx, req.params.id);
    events.emit({ type: 'changed' });
    return reply.code(204).send();
  });

  app.put<{ Params: { id: number }; Body: SetCoverRequest }>(
    '/api/items/:id/cover',
    {
      schema: {
        params: idParam,
        body: { type: 'object', required: ['cover'], additionalProperties: false, properties: { cover: coverChoice } },
      },
    },
    async (req, reply) => {
      await setCover(ctx, req.params.id, req.body.cover);
      events.emit({ type: 'changed' });
      return reply.code(204).send();
    },
  );

  app.put<{ Body: SetFolderCoverRequest }>(
    '/api/folders/cover',
    {
      schema: {
        body: {
          type: 'object',
          required: ['path', 'image'],
          additionalProperties: false,
          properties: { path: { type: 'string' }, image: { type: ['string', 'null'] } },
        },
      },
    },
    async (req, reply) => {
      await setFolderCover(ctx, req.body.path, req.body.image);
      events.emit({ type: 'changed' });
      return reply.code(204).send();
    },
  );
}
