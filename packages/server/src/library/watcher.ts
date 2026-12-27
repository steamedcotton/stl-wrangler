import chokidar from 'chokidar';
import path from 'node:path';
import type { Db } from '../db/client.js';
import { DATA_DIR_NAME } from '../config.js';
import { isStl, toRelative } from './paths.js';
import { fileGone, fileSeen } from './sync.js';

/**
 * Watches the library and keeps the database in sync. The initial scan
 * (ignoreInitial: false) doubles as the startup reconciliation.
 *
 * Resolves once the initial scan has been queued; files keep hashing after that.
 */
export function watchLibrary(db: Db, libraryRoot: string, log: (msg: string) => void) {
  const dataDir = path.join(libraryRoot, DATA_DIR_NAME);

  // Hash one file at a time: hashing many large STLs in parallel thrashes the disk.
  let queue = Promise.resolve();
  const enqueue = (task: () => Promise<void> | void) => {
    queue = queue.then(task).catch((err: unknown) => log(`sync error: ${String(err)}`));
  };

  const watcher = chokidar.watch(libraryRoot, {
    ignored: [
      { path: dataDir, recursive: true },
      (p, stats) => stats?.isFile() === true && !isStl(p),
    ],
    awaitWriteFinish: { stabilityThreshold: 2000, pollInterval: 100 },
  });

  watcher
    .on('add', (p) => enqueue(() => fileSeen(db, libraryRoot, toRelative(libraryRoot, p))))
    .on('change', (p) => enqueue(() => fileSeen(db, libraryRoot, toRelative(libraryRoot, p))))
    .on('unlink', (p) => enqueue(() => fileGone(db, toRelative(libraryRoot, p))))
    .on('error', (err) => log(`watcher error: ${String(err)}`));

  const ready = new Promise<void>((resolve) => watcher.once('ready', () => resolve()));
  return { watcher, ready, idle: () => queue };
}
