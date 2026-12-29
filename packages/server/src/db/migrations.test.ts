import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-migrations-'));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** A copy of the migrations folder holding only the first `n` migrations. */
async function firstMigrations(n: number): Promise<string> {
  const dir = path.join(tmp, `first-${n}`);
  await cp(migrationsFolder, dir, { recursive: true });
  const journalPath = path.join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: unknown[] };
  journal.entries = journal.entries.slice(0, n);
  await writeFile(journalPath, JSON.stringify(journal));
  return dir;
}

it('0001 and 0002 carry existing data over: tags and photos to Items, names into the index', async () => {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: await firstMigrations(1) });
  sqlite.exec(`
    INSERT INTO files (id, path, hash, size, mtime_ms) VALUES (1, 'orc.stl', 'aa', 1, 1), (2, 'elf.stl', 'bb', 1, 1);
    INSERT INTO tags (id, name) VALUES (1, 'miniature');
    INSERT INTO file_tags (file_id, tag_id) VALUES (1, 1);
    INSERT INTO photos (file_id, stored_name, created_at) VALUES (1, 'painted.jpg', 0);
  `);

  migrate(db, { migrationsFolder });

  const tagged = sqlite
    .prepare(
      `SELECT f.path, t.name FROM item_tags it JOIN items i ON i.id = it.item_id
       JOIN files f ON f.id = i.file_id JOIN tags t ON t.id = it.tag_id`,
    )
    .all();
  expect(tagged).toEqual([{ path: 'orc.stl', name: 'miniature' }]);
  const photographed = sqlite
    .prepare(
      'SELECT f.path, p.stored_name FROM photos p JOIN items i ON i.id = p.item_id JOIN files f ON f.id = i.file_id',
    )
    .all();
  expect(photographed).toEqual([{ path: 'orc.stl', stored_name: 'painted.jpg' }]);
  expect(sqlite.prepare('SELECT count(*) AS n FROM items').get()).toEqual({ n: 2 });
  // 0002 indexes the names of files that were already there.
  expect(sqlite.prepare('SELECT name FROM name_index ORDER BY name').all()).toEqual([
    { name: 'elf.stl' },
    { name: 'orc.stl' },
  ]);
  // files.model_id keeps ON DELETE SET NULL.
  const fk = sqlite.prepare("SELECT on_delete FROM pragma_foreign_key_list('files') WHERE \"from\" = 'model_id'").get();
  expect(fk).toEqual({ on_delete: 'SET NULL' });
});

it('0003 rebuilds items without losing tags or photos', async () => {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: await firstMigrations(3) });
  sqlite.exec(`
    INSERT INTO files (id, path, hash, size, mtime_ms) VALUES (1, 'orc.stl', 'aa', 1, 1);
    INSERT INTO items (id, file_id) VALUES (7, 1);
    INSERT INTO tags (id, name) VALUES (1, 'miniature');
    INSERT INTO item_tags (item_id, tag_id) VALUES (7, 1);
    INSERT INTO photos (item_id, stored_name, created_at) VALUES (7, 'painted.jpg', 0);
  `);

  migrate(db, { migrationsFolder });

  expect(sqlite.prepare('SELECT id, file_id, cover_photo_id FROM items').all()).toEqual([
    { id: 7, file_id: 1, cover_photo_id: null },
  ]);
  expect(sqlite.prepare('SELECT item_id, tag_id FROM item_tags').all()).toEqual([{ item_id: 7, tag_id: 1 }]);
  expect(sqlite.prepare('SELECT item_id, stored_name, preview_name FROM photos').all()).toEqual([
    { item_id: 7, stored_name: 'painted.jpg', preview_name: null },
  ]);
  expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  expect(() => sqlite.exec(`UPDATE items SET cover_photo_id = 1, cover_image = 'a.jpg' WHERE id = 7`)).toThrow(
    /items_one_cover/,
  );
  // Deleting a photo or file clears a Cover that points at it.
  sqlite.exec(`UPDATE items SET cover_photo_id = 1 WHERE id = 7; DELETE FROM photos;`);
  expect(sqlite.prepare('SELECT cover_photo_id FROM items').get()).toEqual({ cover_photo_id: null });
  const coverFks = sqlite
    .prepare('SELECT "from", on_delete FROM pragma_foreign_key_list(\'items\') WHERE "from" LIKE \'cover%\' ORDER BY 1')
    .all();
  expect(coverFks).toEqual([
    { from: 'cover_file_id', on_delete: 'SET NULL' },
    // Added by 0006.
    { from: 'cover_model_id', on_delete: 'SET NULL' },
    { from: 'cover_photo_id', on_delete: 'SET NULL' },
  ]);
});

it('0004 adds the Trash; deleting a trash entry deletes the records in it', () => {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  migrate(drizzle(sqlite), { migrationsFolder });
  for (const table of ['files', 'models']) {
    const fk = sqlite
      .prepare(`SELECT on_delete FROM pragma_foreign_key_list('${table}') WHERE "from" = 'trash_id'`)
      .get();
    expect(fk).toEqual({ on_delete: 'CASCADE' });
  }
  sqlite.exec(`
    INSERT INTO trash (id, kind, original_path, stored_name, trashed_at) VALUES (1, 'stl', 'orc.stl', 'x', 0);
    INSERT INTO files (id, path, hash, size, mtime_ms, missing_since, trash_id) VALUES (1, '.stl-wrangler/trash/x/orc.stl', 'aa', 1, 1, 0, 1);
    INSERT INTO items (file_id) VALUES (1);
    DELETE FROM trash;
  `);
  expect(sqlite.prepare('SELECT (SELECT count(*) FROM files) + (SELECT count(*) FROM items) AS n').get()).toEqual({
    n: 0,
  });
});

it('0006 marks existing Models as Models, keeps tags, and counts a chosen Model among the Covers', async () => {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: await firstMigrations(6) });
  sqlite.exec(`
    INSERT INTO models (id, path) VALUES (1, 'dragon');
    INSERT INTO items (id, model_id) VALUES (1, 1);
    INSERT INTO tags (id, name) VALUES (1, 'dragon');
    INSERT INTO item_tags (item_id, tag_id) VALUES (1, 1);
  `);
  migrate(db, { migrationsFolder });

  expect(sqlite.prepare('SELECT kind FROM models').all()).toEqual([{ kind: 'model' }]);
  expect(sqlite.prepare('SELECT count(*) AS n FROM item_tags').get()).toEqual({ n: 1 });
  const fk = sqlite
    .prepare(`SELECT on_delete FROM pragma_foreign_key_list('items') WHERE "from" = 'cover_model_id'`)
    .get();
  expect(fk).toEqual({ on_delete: 'SET NULL' });

  sqlite.exec(`
    INSERT INTO models (id, path, kind) VALUES (2, 'set', 'set');
    INSERT INTO items (id, model_id, cover_model_id) VALUES (2, 2, 1);
  `);
  expect(() => sqlite.exec(`UPDATE items SET cover_image = 'a.png' WHERE id = 2`)).toThrow(/items_one_cover/);
  sqlite.exec('DELETE FROM models WHERE id = 1');
  expect(sqlite.prepare('SELECT cover_model_id FROM items WHERE id = 2').get()).toEqual({ cover_model_id: null });
});
