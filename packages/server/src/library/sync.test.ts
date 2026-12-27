import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/client.js';
import { files, items } from '../db/schema.js';
import { fileGone, fileSeen, forgetHidden, markVanished } from './sync.js';
import { addTag, fileByPath, put, tagNames } from './test-utils.js';

let root: string;
let db: Db;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  db = openDb(':memory:');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('fileSeen', () => {
  it('creates a record with a hash and an Item for a new file', async () => {
    await put(root, 'cube.stl', 'solid cube');
    await fileSeen(db, root, 'cube.stl');

    const row = db.select().from(files).get();
    expect(row).toMatchObject({ path: 'cube.stl', size: 10, missingSince: null, modelId: null });
    expect(row?.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(db.select().from(items).all()).toEqual([expect.objectContaining({ fileId: row!.id, modelId: null })]);
  });

  it('re-links metadata when a file is moved outside the app', async () => {
    await put(root, 'orc.stl', 'solid orc');
    await fileSeen(db, root, 'orc.stl');
    const original = fileByPath(db, 'orc.stl');
    addTag(db, { fileId: original.id }, 'miniature');

    // What the watcher reports for a move: unlink, then add at the new path.
    await rename(path.join(root, 'orc.stl'), path.join(root, 'orc-renamed.stl'));
    fileGone(db, 'orc.stl');
    await fileSeen(db, root, 'orc-renamed.stl');

    const rows = db.select().from(files).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: original.id, path: 'orc-renamed.stl', missingSince: null });
    expect(tagNames(db, { fileId: original.id })).toEqual(['miniature']);
  });

  it('re-links the most recently Missing record when several have the same contents', async () => {
    await put(root, 'old.stl', 'same');
    await put(root, 'recent.stl', 'same');
    await fileSeen(db, root, 'old.stl');
    await fileSeen(db, root, 'recent.stl');
    await rm(path.join(root, 'old.stl'));
    await rm(path.join(root, 'recent.stl'));
    fileGone(db, 'old.stl', new Date(1000));
    fileGone(db, 'recent.stl', new Date(2000));
    const recentId = fileByPath(db, 'recent.stl').id;

    await put(root, 'back.stl', 'same');
    await fileSeen(db, root, 'back.stl');

    expect(fileByPath(db, 'back.stl').id).toBe(recentId);
  });

  it('does not steal the record of a file that still exists', async () => {
    await put(root, 'a.stl', 'same');
    await put(root, 'b.stl', 'same');
    await fileSeen(db, root, 'a.stl');
    await fileSeen(db, root, 'b.stl');

    expect(
      db
        .select()
        .from(files)
        .all()
        .map((r) => r.path)
        .sort(),
    ).toEqual(['a.stl', 'b.stl']);
  });
});

describe('fileGone', () => {
  it('keeps the record but marks it missing', async () => {
    await put(root, 'cube.stl', 'solid cube');
    await fileSeen(db, root, 'cube.stl');
    fileGone(db, 'cube.stl');

    expect(db.select().from(files).get()?.missingSince).toBeInstanceOf(Date);
  });
});

describe('markVanished', () => {
  it('lets a file moved while the app was closed re-link on the next scan', async () => {
    await put(root, 'orc.stl', 'solid orc');
    await fileSeen(db, root, 'orc.stl');
    const original = fileByPath(db, 'orc.stl');
    addTag(db, { fileId: original.id }, 'miniature');

    // App closed; file moved; app starts. The scan reports only the new path.
    await put(root, 'minis/orc.stl', 'solid orc');
    await rm(path.join(root, 'orc.stl'));
    markVanished(db, root);
    await fileSeen(db, root, 'minis/orc.stl');

    expect(db.select().from(files).all()).toEqual([
      expect.objectContaining({ id: original.id, path: 'minis/orc.stl', missingSince: null }),
    ]);
    expect(tagNames(db, { fileId: original.id })).toEqual(['miniature']);
  });

  it('leaves files that are still on disk alone', async () => {
    await put(root, 'cube.stl', 'solid cube');
    await fileSeen(db, root, 'cube.stl');
    markVanished(db, root);

    expect(fileByPath(db, 'cube.stl').missingSince).toBeNull();
  });
});

describe('forgetHidden', () => {
  it('deletes records of hidden files and folders, keeping trashed ones', async () => {
    for (const rel of ['minis/orc.stl', 'minis/._orc.stl', '.Trashes/501/elf.stl', 'keep.stl']) {
      await put(root, rel, rel);
      await fileSeen(db, root, rel);
    }
    const { trashPaths } = await import('./trash.js');
    await trashPaths({ db, libraryRoot: root, dataDir: path.join(root, '.stl-wrangler') }, ['keep.stl']);

    forgetHidden(db);

    const left = db.select({ path: files.path, trashId: files.trashId }).from(files).all();
    expect(
      left.map((f) => [f.path.startsWith('.stl-wrangler/trash/') ? 'trashed' : f.path, f.trashId !== null]).sort(),
    ).toEqual([
      ['minis/orc.stl', false],
      ['trashed', true],
    ]);
  });
});
