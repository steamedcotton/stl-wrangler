import fastifyMultipart from '@fastify/multipart';
import type { CommitUploadRequest, CommitUploadResult, StagedUpload } from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import type { LibraryContext } from '../library/browse.js';
import { DomainError } from '../library/errors.js';
import type { LibraryEvents } from '../library/events.js';
import type { IncomingFile, Uploads } from '../library/uploads.js';

/** STLs can be huge; this is per file. */
const MAX_FILE_BYTES = 4 * 1024 ** 3;

export async function uploadRoutes(
  app: FastifyInstance,
  opts: LibraryContext & { events: LibraryEvents; uploads: Uploads },
) {
  const { uploads, events } = opts;
  // Registered here, so only these routes accept multipart bodies.
  await app.register(fastifyMultipart, {
    limits: { fileSize: MAX_FILE_BYTES, files: 5000, fields: 5, fieldSize: 4 * 1024 * 1024 },
  });

  app.post<{ Querystring: { folder?: string } }>('/api/uploads', async (req): Promise<StagedUpload> => {
    let paths: unknown = null;
    let index = 0;
    async function* incoming(): AsyncGenerator<IncomingFile> {
      for await (const part of req.parts()) {
        if (part.type === 'field') {
          if (part.fieldname === 'paths') {
            try {
              paths = JSON.parse(String(part.value));
            } catch {
              throw new DomainError('The paths field must be a JSON array');
            }
          }
          continue;
        }
        const given = Array.isArray(paths) ? paths[index] : undefined;
        index++;
        yield { path: typeof given === 'string' ? given : part.filename, stream: part.file };
      }
    }
    return uploads.stage(req.query.folder ?? '', incoming());
  });

  app.post<{ Params: { id: string }; Body: CommitUploadRequest }>(
    '/api/uploads/:id/commit',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            skip: { type: 'array', items: { type: 'integer' }, maxItems: 5000 },
            newModel: { type: 'string', maxLength: 255 },
          },
        },
      },
    },
    async (req): Promise<CommitUploadResult> => {
      const result = await uploads.commit(req.params.id, req.body);
      events.emit({ type: 'changed' });
      return result;
    },
  );

  app.delete<{ Params: { id: string } }>('/api/uploads/:id', async (req, reply) => {
    await uploads.discard(req.params.id);
    return reply.code(204).send();
  });
}
