import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db/client.js';
import { LibraryEvents } from './library/events.js';
import { watchLibrary } from './library/watcher.js';

const config = loadConfig();
mkdirSync(config.dataDir, { recursive: true });

const db = openDb(path.join(config.dataDir, 'library.db'));
const events = new LibraryEvents();
const app = await buildApp({ db, libraryRoot: config.libraryRoot, dataDir: config.dataDir, events, logger: true });

const { ready } = watchLibrary(db, config.libraryRoot, {
  log: (msg) => app.log.warn(msg),
  onChange: () => events.emit({ type: 'changed' }),
});
void ready.then(() => app.log.info('Initial library scan complete'));

await app.listen({ host: config.host, port: config.port });
