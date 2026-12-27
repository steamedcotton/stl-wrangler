import { eq } from 'drizzle-orm';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/client.js';
import { fileTags, files, tags } from '../db/schema.js';
import { fileGone, fileSeen } from './sync.js';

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
  it('creates a record with a hash for a new file', async () => {
    await writeFile(path.join(root, 'cube.stl'), 'solid cube');
    await fileSeen(db, root, 'cube.stl');

    const row = db.select().from(files).get();
    expect(row).toMatchObject({ path: 'cube.stl', size: 10, missingSince: null });
    expect(row?.hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('re-links metadata when a file is moved outside the app', async () => {
    await writeFile(path.join(root, 'orc.stl'), 'solid orc');
    await fileSeen(db, root, 'orc.stl');
    const original = db.select().from(files).get()!;
    const tag = db.insert(tags).values({ name: 'miniature' }).returning().get();
    db.insert(fileTags).values({ fileId: original.id, tagId: tag.id }).run();

    // What the watcher reports for a move: unlink, then add at the new path.
    await rename(path.join(root, 'orc.stl'), path.join(root, 'orc-renamed.stl'));
    fileGone(db, 'orc.stl');
    await fileSeen(db, root, 'orc-renamed.stl');

    const rows = db.select().from(files).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: original.id, path: 'orc-renamed.stl', missingSince: null });
    expect(db.select().from(fileTags).where(eq(fileTags.fileId, original.id)).all()).toHaveLength(1);
  });

  it('does not steal the record of a file that still exists', async () => {
    await writeFile(path.join(root, 'a.stl'), 'same');
    await writeFile(path.join(root, 'b.stl'), 'same');
    await fileSeen(db, root, 'a.stl');
    await fileSeen(db, root, 'b.stl');

    expect(db.select().from(files).all().map((r) => r.path).sort()).toEqual(['a.stl', 'b.stl']);
  });
});

describe('fileGone', () => {
  it('keeps the record but marks it missing', async () => {
    await writeFile(path.join(root, 'cube.stl'), 'solid cube');
    await fileSeen(db, root, 'cube.stl');
    fileGone(db, 'cube.stl');

    expect(db.select().from(files).get()?.missingSince).toBeInstanceOf(Date);
  });
});
