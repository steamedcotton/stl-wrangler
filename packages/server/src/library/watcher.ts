import chokidar from 'chokidar';
import path from 'node:path';
import type { Db } from '../db/client.js';
import { DATA_DIR_NAME } from '../config.js';
import { folderGone, folderSeen, settleModels } from './models.js';
import { isStl, toRelative } from './paths.js';
import { fileGone, fileSeen, markVanished } from './sync.js';

export interface WatchOptions {
  log: (msg: string) => void;
  /** Called after each change has been applied to the database. */
  onChange?: () => void;
}

/**
 * Watches the library and keeps the database in sync. The initial scan
 * (ignoreInitial: false) doubles as the startup reconciliation.
 *
 * Resolves once the initial scan has been queued; files keep hashing after that.
 */
export function watchLibrary(db: Db, libraryRoot: string, { log, onChange }: WatchOptions) {
  const dataDir = path.join(libraryRoot, DATA_DIR_NAME);

  // Anything that vanished while the app was closed must be Missing before the
  // scan reports its new location, or it can't be re-linked.
  markVanished(db, libraryRoot);

  // Hash one file at a time: hashing many large STLs in parallel thrashes the disk.
  // When the queue drains, decide where Missing Models went (their Parts have
  // had the chance to re-link by then).
  let queue = Promise.resolve();
  let pending = 0;
  const enqueue = (task: () => Promise<void> | void) => {
    pending++;
    queue = queue
      .then(task)
      .catch((err: unknown) => log(`sync error: ${String(err)}`))
      .then(() => {
        if (--pending === 0) settleModels(db, libraryRoot);
        onChange?.();
      })
      .catch((err: unknown) => log(`settle error: ${String(err)}`));
  };
  const rel = (p: string) => toRelative(libraryRoot, p);

  const watcher = chokidar.watch(libraryRoot, {
    ignored: [
      { path: dataDir, recursive: true },
      (p, stats) => stats?.isFile() === true && !isStl(p),
    ],
    awaitWriteFinish: { stabilityThreshold: 2000, pollInterval: 100 },
  });

  watcher
    .on('add', (p) => enqueue(() => fileSeen(db, libraryRoot, rel(p))))
    .on('change', (p) => enqueue(() => fileSeen(db, libraryRoot, rel(p))))
    .on('unlink', (p) => enqueue(() => fileGone(db, rel(p))))
    .on('addDir', (p) => enqueue(() => folderSeen(db, rel(p))))
    .on('unlinkDir', (p) => enqueue(() => folderGone(db, rel(p))))
    .on('error', (err) => log(`watcher error: ${String(err)}`));

  const ready = new Promise<void>((resolve) => watcher.once('ready', () => resolve()));
  return { watcher, ready, idle: () => queue };
}
