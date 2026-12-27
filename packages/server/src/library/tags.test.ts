import type { TagCount, TagItemsResult } from '@stl-wrangler/shared';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { tags } from '../db/schema.js';
import { LibraryEvents } from './events.js';
import { folderGone, markModel } from './models.js';
import { fileSeen } from './sync.js';
import { listTags, normalizeTag, tagItems } from './tags.js';
import { fileByPath, itemOf, put, tagNames } from './test-utils.js';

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

const itemId = (rel: string) => itemOf(db, { fileId: fileByPath(db, rel).id })!.id;

describe('normalizeTag', () => {
  it.each([
    ['miniature', 'miniature'],
    ['#Miniature', 'miniature'],
    ['  ##Terrain ', 'terrain'],
    ['Dungeons & Dragons', 'dungeons-dragons'],
    ['sci_fi', 'sci-fi'],
    ['-- 28mm --', '28mm'],
    ['Ébène', 'ébène'],
    ['ドラゴン', 'ドラゴン'],
  ])('%j → %j', (input, tag) => {
    expect(normalizeTag(input)).toBe(tag);
  });

  it('refuses tags with nothing usable, or too long', () => {
    for (const input of ['', '#', '!!!', ' - ', 'x'.repeat(41)]) expect(() => normalizeTag(input)).toThrow();
  });
});

describe('tagItems', () => {
  it('adds and removes tags on many Items at once', async () => {
    await library({ 'orc.stl': 'o', 'elf.stl': 'e' });
    const ids = [itemId('orc.stl'), itemId('elf.stl')];

    tagItems(db, ids, { add: ['Miniature', '#dnd'] });
    const result = tagItems(db, ids, { remove: ['dnd'] });

    expect(result).toEqual([
      { id: ids[0], tags: ['miniature'] },
      { id: ids[1], tags: ['miniature'] },
    ]);
  });

  it('keeps existing tags when adding to Items that already have some', async () => {
    await library({ 'orc.stl': 'o', 'elf.stl': 'e' });
    tagItems(db, [itemId('orc.stl')], { add: ['painted'] });

    tagItems(db, [itemId('orc.stl'), itemId('elf.stl')], { add: ['miniature'] });

    expect(tagNames(db, { fileId: fileByPath(db, 'orc.stl').id })).toEqual(['miniature', 'painted']);
    expect(tagNames(db, { fileId: fileByPath(db, 'elf.stl').id })).toEqual(['miniature']);
  });

  it('deletes a tag once no Item uses it', async () => {
    await library({ 'orc.stl': 'o' });
    tagItems(db, [itemId('orc.stl')], { add: ['miniature'] });
    tagItems(db, [itemId('orc.stl')], { remove: ['miniature'] });

    expect(db.select().from(tags).all()).toEqual([]);
  });

  it('changes nothing if a tag is unusable or an Item is unknown', async () => {
    await library({ 'orc.stl': 'o' });

    expect(() => tagItems(db, [itemId('orc.stl')], { add: ['ok', '!!!'] })).toThrow(/Not a usable tag/);
    expect(() => tagItems(db, [itemId('orc.stl'), 9999], { add: ['ok'] })).toThrow(/no longer exist/);
    expect(db.select().from(tags).all()).toEqual([]);
  });

  it('tags a Model as one Item', async () => {
    await library({ 'dragon/body.stl': 'b', 'dragon/tail.stl': 't' });
    const model = markModel(db, root, 'dragon');

    tagItems(db, [itemOf(db, { modelId: model.id })!.id], { add: ['miniature'] });

    expect(tagNames(db, { modelId: model.id })).toEqual(['miniature']);
  });
});

describe('listTags', () => {
  it('counts present Items, most used first', async () => {
    await library({ 'orc.stl': 'o', 'elf.stl': 'e', 'dragon/body.stl': 'b' });
    const model = markModel(db, root, 'dragon');
    tagItems(db, [itemId('orc.stl'), itemId('elf.stl')], { add: ['miniature'] });
    tagItems(db, [itemId('orc.stl')], { add: ['painted'] });
    tagItems(db, [itemOf(db, { modelId: model.id })!.id], { add: ['boss'] });
    folderGone(db, 'dragon');

    expect(listTags(db)).toEqual([
      { name: 'miniature', count: 2 },
      { name: 'painted', count: 1 },
    ]);
  });
});

it('routes tag Items and list tags', async () => {
  await library({ 'orc.stl': 'o' });
  const events = new LibraryEvents();
  const seen: unknown[] = [];
  events.on((e) => seen.push(e));
  const app = await buildApp({ db, libraryRoot: root, dataDir: path.join(root, '.stl-wrangler'), events });

  const tagged = await app.inject({
    method: 'POST',
    url: '/api/items/tags',
    payload: { items: [itemId('orc.stl')], add: ['Miniature'] },
  });
  expect(tagged.json<TagItemsResult>()).toEqual({ items: [{ id: itemId('orc.stl'), tags: ['miniature'] }] });
  expect(seen).toEqual([{ type: 'changed' }]);

  const list = await app.inject({ method: 'GET', url: '/api/tags' });
  expect(list.json<TagCount[]>()).toEqual([{ name: 'miniature', count: 1 }]);

  const bad = await app.inject({
    method: 'POST',
    url: '/api/items/tags',
    payload: { items: [itemId('orc.stl')], add: ['!!!'] },
  });
  expect(bad.statusCode).toBe(400);
});
