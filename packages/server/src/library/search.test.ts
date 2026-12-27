import type { SearchResponse } from '@stl-wrangler/shared';
import { sql } from 'drizzle-orm';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { folderGone, markModel, settleModels, unmarkModel } from './models.js';
import { parseQuery, searchItems } from './search.js';
import { fileGone, fileSeen } from './sync.js';
import { addTag, fileByPath, put } from './test-utils.js';

let root: string;
let db: Db;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  await mkdir(path.join(root, '.stl-wrangler'));
  db = openDb(':memory:');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function library(contents: Record<string, string>) {
  for (const [rel, body] of Object.entries(contents)) {
    await put(root, rel, body);
    await fileSeen(db, root, rel);
  }
}

const ctx = () => ({ db, libraryRoot: root, dataDir: path.join(root, '.stl-wrangler') });
const names = async (q: string) => (await searchItems(ctx(), q)).items.map((i) => i.name);
const indexed = () => db.all<{ name: string }>(sql`SELECT name FROM name_index ORDER BY name`).map((r) => r.name);

describe('parseQuery', () => {
  it('splits words from #tags', () => {
    expect(parseQuery('  dragon  #Miniature arm # ')).toEqual({ words: ['dragon', 'arm'], tags: ['miniature'] });
  });
});

describe('the name index', () => {
  it('follows files and Models as they are added, moved and removed', async () => {
    await library({ 'dragon/body.stl': 'body', 'orc.stl': 'orc' });
    const model = markModel(db, root, 'dragon');
    expect(indexed()).toEqual(['body.stl', 'dragon', 'orc.stl']);

    await rename(path.join(root, 'orc.stl'), path.join(root, 'orc-warrior.stl'));
    fileGone(db, 'orc.stl');
    await fileSeen(db, root, 'orc-warrior.stl');
    expect(indexed()).toEqual(['body.stl', 'dragon', 'orc-warrior.stl']);

    await rename(path.join(root, 'dragon'), path.join(root, 'wyrm'));
    folderGone(db, 'dragon');
    fileGone(db, 'dragon/body.stl');
    await fileSeen(db, root, 'wyrm/body.stl');
    settleModels(db, root);
    expect(indexed()).toEqual(['body.stl', 'orc-warrior.stl', 'wyrm']);

    unmarkModel(db, model.id);
    expect(indexed()).toEqual(['body.stl', 'orc-warrior.stl']);
  });
});

describe('searchItems', () => {
  it('matches any part of a name, ignoring case and accents', async () => {
    await library({ 'OrcWarrior_v2.stl': 'a', 'Éclair.stl': 'b', 'dragon.stl': 'c' });

    expect(await names('rag')).toEqual(['dragon.stl']);
    expect(await names('WARRIOR')).toEqual(['OrcWarrior_v2.stl']);
    expect(await names('eclair')).toEqual(['Éclair.stl']);
    expect(await names('ÉCLAIR')).toEqual(['Éclair.stl']);
    expect(await names('v2')).toEqual(['OrcWarrior_v2.stl']);
  });

  it('treats % and _ in short words literally', async () => {
    await library({ '50% scale.stl': 'a', 'a_b.stl': 'b', 'plain.stl': 'c' });

    expect(await names('0%')).toEqual(['50% scale.stl']);
    expect(await names('_')).toEqual(['a_b.stl']);
  });

  it('finds a Model through its Parts and says which Part matched', async () => {
    await library({ 'dragon/arms/left.stl': 'l', 'dragon/body.stl': 'b', 'left-hand.stl': 'h' });
    markModel(db, root, 'dragon');

    const { items } = await searchItems(ctx(), 'left');
    expect(items.map((i) => [i.name, i.matchedParts])).toEqual([
      ['left-hand.stl', []],
      ['dragon', ['arms/left.stl']],
    ]);
  });

  it('does not point at Parts when the Model’s own name matched', async () => {
    await library({ 'dragon/dragon-body.stl': 'b' });
    markModel(db, root, 'dragon');

    expect((await searchItems(ctx(), 'dragon')).items).toEqual([
      expect.objectContaining({ name: 'dragon', matchedParts: [] }),
    ]);
  });

  it('needs every word, each matching the Item or one of its Parts', async () => {
    await library({ 'dragon/arms/left.stl': 'l', 'dragon/body.stl': 'b', 'orc.stl': 'o' });
    markModel(db, root, 'dragon');

    expect((await searchItems(ctx(), 'dragon left')).items).toEqual([
      expect.objectContaining({ name: 'dragon', matchedParts: ['arms/left.stl'] }),
    ]);
    expect(await names('dragon orc')).toEqual([]);
  });

  it('filters by #tags, with or without words', async () => {
    await library({ 'orc.stl': 'o', 'elf.stl': 'e', 'tower.stl': 't' });
    addTag(db, { fileId: fileByPath(db, 'orc.stl').id }, 'miniature');
    addTag(db, { fileId: fileByPath(db, 'elf.stl').id }, 'miniature');
    addTag(db, { fileId: fileByPath(db, 'elf.stl').id }, 'dnd');

    expect(await names('#miniature')).toEqual(['elf.stl', 'orc.stl']);
    expect(await names('#miniature #DND')).toEqual(['elf.stl']);
    expect(await names('orc #miniature')).toEqual(['orc.stl']);
    expect(await names('tower #miniature')).toEqual([]);
  });

  it('leaves out Missing files and Parts of Missing Models', async () => {
    await library({ 'gone.stl': 'g', 'dragon/body.stl': 'b' });
    markModel(db, root, 'dragon');
    fileGone(db, 'gone.stl');
    folderGone(db, 'dragon');

    expect(await names('gone')).toEqual([]);
    expect(await names('body')).toEqual([]);
    expect(await names('dragon')).toEqual([]);
  });

  it('lists every Item for an empty query, a page at a time', async () => {
    await library({ 'b.stl': 'b', 'a10.stl': 'a10', 'a9.stl': 'a9', 'castle/keep.stl': 'k' });
    markModel(db, root, 'castle');

    const all = await searchItems(ctx(), '');
    expect([all.total, all.items.map((i) => i.name)]).toEqual([4, ['a9.stl', 'a10.stl', 'b.stl', 'castle']]);
    const page = await searchItems(ctx(), '', { offset: 1, limit: 2 });
    expect([page.total, page.items.map((i) => i.name)]).toEqual([4, ['a10.stl', 'b.stl']]);
  });
});

it('GET /api/items searches', async () => {
  await library({ 'dragon.stl': 'd', 'orc.stl': 'o' });
  const app = await buildApp({ ...ctx() });

  const res = await app.inject({ method: 'GET', url: `/api/items?q=${encodeURIComponent('drag')}` });
  expect(res.json<SearchResponse>()).toMatchObject({ query: 'drag', total: 1, items: [{ name: 'dragon.stl' }] });
});
