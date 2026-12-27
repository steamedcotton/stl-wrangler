import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/client.js';
import { files } from '../db/schema.js';
import { put } from './test-utils.js';
import { ignoredByWatcher, watchLibrary } from './watcher.js';

let root: string;
let db: Db;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  db = openDb(':memory:');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('ignoredByWatcher', () => {
  const ignored = (rel: string, isFile: boolean | undefined) => ignoredByWatcher(root, path.join(root, rel), isFile);

  it('skips hidden files and folders, the data folder, and files that aren’t STLs', () => {
    expect(ignored('minis/._orc.stl', true)).toBe(true);
    expect(ignored('.Trashes', false)).toBe(true);
    expect(ignored('.Spotlight-V100/store.db', undefined)).toBe(true);
    expect(ignored('.stl-wrangler', undefined)).toBe(true);
    expect(ignored('minis/notes.txt', true)).toBe(true);
  });

  it('watches the library itself, folders and STLs', () => {
    expect(ignored('', false)).toBe(false);
    expect(ignored('minis', false)).toBe(false);
    expect(ignored('minis/orc.stl', true)).toBe(false);
    expect(ignored('minis/orc.stl', undefined)).toBe(false);
  });
});

describe('watchLibrary', () => {
  it('indexes only real STLs on a drive full of macOS metadata files', async () => {
    for (const rel of ['minis/orc.stl', 'minis/._orc.stl', '._top.stl', '.Trashes/501/elf.stl', 'minis/.DS_Store']) {
      await put(root, rel, 'solid x');
    }
    await mkdir(path.join(root, '.stl-wrangler'));

    const { watcher, ready, idle } = watchLibrary(db, root, { log: () => {} });
    try {
      await ready;
      await idle();
      expect(db.select({ path: files.path }).from(files).all()).toEqual([{ path: 'minis/orc.stl' }]);
    } finally {
      await watcher.close();
    }
  }, 15_000);
});
