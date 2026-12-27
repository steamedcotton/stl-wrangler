import type { LibraryEvent } from '@stl-wrangler/shared';
import type { FastifyInstance } from 'fastify';
import type { LibraryEvents } from '../library/events.js';

/** How long to gather 'changed' events into one: a folder move fires one per file. */
const CHANGED_COALESCE_MS = 200;
const HEARTBEAT_MS = 25_000;

/** Server-sent events: tells open tabs to refetch what they're showing. */
export async function eventRoutes(app: FastifyInstance, opts: { events: LibraryEvents }) {
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write(': connected\n\n');

    const send = (event: LibraryEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    let pendingChange: NodeJS.Timeout | undefined;
    const off = opts.events.on((event) => {
      if (event.type !== 'changed') return send(event);
      pendingChange ??= setTimeout(() => {
        pendingChange = undefined;
        send(event);
      }, CHANGED_COALESCE_MS);
    });
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    req.raw.on('close', () => {
      off();
      clearInterval(heartbeat);
      clearTimeout(pendingChange);
    });
  });
}
