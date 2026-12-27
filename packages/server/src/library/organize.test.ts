import type { OperationResult } from '@stl-wrangler/shared';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { files, models } from '../db/schema.js';
import { LibraryEvents } from './events.js';
import { markModel } from './models.js';
import { createFolder, markModels, moveInto, renamePath, unmark } from './organize.js';
import { searchItems } from './search.js';
import { fileGone, fileSeen } from './sync.js';
import { addPhoto, addTag, fileByPath, itemOf, modelByPath, put, tagNames } from './test-utils.js';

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

const ctx = () => ({ db, libraryRoot: root, dataDir: path.join(root, '.stl-wrangler') });
const onDisk = (rel: string) => existsSync(path.join(root, rel));

async function library(contents: Record<string, string>) {
  for (const [rel, body] of Object.entries(contents)) {
    await put(root, rel, body);
    if (rel.endsWith('.stl')) await fileSeen(db, root, rel);
  }
}

describe('createFolder', () => {
  it('creates a folder', async () => {
    await mkdir(path.join(root, 'minis'));
    expect(await createFolder(ctx(), 'minis', '  orcs ')).toBe('minis/orcs');
    expect(onDisk('minis/orcs')).toBe(true);
  });

  it('refuses bad names, existing folders and missing parents', async () => {
    await mkdir(path.join(root, 'minis'));
    for (const name of ['', '..', 'a/b', '.hidden']) {
      await expect(createFolder(ctx(), '', name)).rejects.toThrow();
    }
    await expect(createFolder(ctx(), '', 'minis')).rejects.toThrow(/already exists/);
    await expect(createFolder(ctx(), 'nope', 'x')).rejects.toThrow(/Not a folder/);
    await expect(createFolder(ctx(), '.stl-wrangler', 'x')).rejects.toThrow();
  });
});

describe('moving', () => {
  it('moves an STL on disk and keeps its record, so the watcher has nothing to do', async () => {
    await library({ 'orc.stl': 'orc', 'minis/.keep': '' });
    const orc = fileByPath(db, 'orc.stl');
    addTag(db, { fileId: orc.id }, 'miniature');

    await moveInto(ctx(), ['orc.stl'], 'minis');
    // The watcher's events for the move arrive afterwards.
    fileGone(db, 'orc.stl');
    await fileSeen(db, root, 'minis/orc.stl');

    expect(onDisk('minis/orc.stl')).toBe(true);
    expect(db.select().from(files).all()).toEqual([
      expect.objectContaining({ id: orc.id, path: 'minis/orc.stl', missingSince: null }),
    ]);
    expect(tagNames(db, { fileId: orc.id })).toEqual(['miniature']);
  });

  it('moves a folder with everything in it, Models included', async () => {
    await library({ 'stuff/a.stl': 'a', 'stuff/dragon/body.stl': 'body', 'archive/.keep': '' });
    const model = markModel(db, root, 'stuff/dragon');

    await moveInto(ctx(), ['stuff'], 'archive');

    expect(fileByPath(db, 'archive/stuff/a.stl')).toBeDefined();
    expect(fileByPath(db, 'archive/stuff/dragon/body.stl').modelId).toBe(model.id);
    expect(modelByPath(db, 'archive/stuff/dragon').id).toBe(model.id);
  });

  it('warns before a Standalone STL’s tags move into a Model, and merges them when confirmed', async () => {
    await library({ 'tail.stl': 'tail', 'dragon/body.stl': 'body' });
    const model = markModel(db, root, 'dragon');
    const tail = fileByPath(db, 'tail.stl');
    addTag(db, { fileId: tail.id }, 'dnd');

    const warnings = await moveInto(ctx(), ['tail.stl'], 'dragon', { preview: true });
    expect(warnings).toEqual(['The tags and photos of tail.stl will move to the Model dragon.']);
    expect(onDisk('tail.stl')).toBe(true);

    await moveInto(ctx(), ['tail.stl'], 'dragon');
    expect(fileByPath(db, 'dragon/tail.stl')).toMatchObject({ id: tail.id, modelId: model.id });
    expect(tagNames(db, { modelId: model.id })).toEqual(['dnd']);
  });

  it('warns that a Part leaving its Model starts with no tags', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/tail.stl': 'tail' });
    markModel(db, root, 'dragon');

    expect(await moveInto(ctx(), ['dragon/tail.stl'], '')).toEqual([
      'tail.stl will leave the Model dragon and start with no tags.',
    ]);
    const tail = fileByPath(db, 'tail.stl');
    expect(tail.modelId).toBeNull();
    expect(itemOf(db, { fileId: tail.id })).toBeDefined();
  });

  it('moves within a Model without warnings', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/arms/.keep': '' });
    const model = markModel(db, root, 'dragon');

    expect(await moveInto(ctx(), ['dragon/body.stl'], 'dragon/arms')).toEqual([]);
    expect(fileByPath(db, 'dragon/arms/body.stl').modelId).toBe(model.id);
  });

  it('checks the whole batch before moving anything', async () => {
    await library({ 'a.stl': 'a', 'b.stl': 'b', 'dest/b.stl': 'other b' });

    await expect(moveInto(ctx(), ['a.stl', 'b.stl'], 'dest')).rejects.toThrow(/already exists/);
    expect(onDisk('a.stl')).toBe(true);
    expect(onDisk('dest/a.stl')).toBe(false);
  });

  it('refuses moves that break the rules', async () => {
    await library({
      'a.stl': 'a',
      'x/a.stl': 'xa',
      'folder/inner/c.stl': 'c',
      'dragon/body.stl': 'body',
      'castle/keep.stl': 'keep',
      'readme.txt': 'hi',
    });
    markModel(db, root, 'dragon');
    markModel(db, root, 'castle');

    const refuse = (paths: string[], to: string, why: RegExp) =>
      expect(moveInto(ctx(), paths, to)).rejects.toThrow(why);
    await refuse(['folder'], 'folder/inner', /into itself/);
    await refuse(['castle'], 'dragon', /can’t contain Models/);
    await refuse(['a.stl', 'x/a.stl'], 'folder', /both end up/);
    await refuse(['folder', 'folder/inner'], 'x', /also being moved/);
    await refuse(['readme.txt'], 'folder', /Only STLs and folders/);
    await refuse(['gone.stl'], 'folder', /no longer exists/);
    await refuse(['a.stl'], '.stl-wrangler', /Not a usable/);
    await refuse(['a.stl'], 'nowhere', /Not a folder/);
    await refuse(['a.stl'], '', /already there/);
  });

  it('clears stale records left at the destination', async () => {
    await library({ 'orc.stl': 'new orc', 'minis/orc.stl': 'old orc' });
    const old = fileByPath(db, 'minis/orc.stl');
    await rm(path.join(root, 'minis/orc.stl'));
    fileGone(db, 'minis/orc.stl');

    await moveInto(ctx(), ['orc.stl'], 'minis');

    expect(
      db
        .select()
        .from(files)
        .all()
        .map((f) => [f.path, f.id === old.id]),
    ).toEqual([['minis/orc.stl', false]]);
  });
});

describe('renamePath', () => {
  it('renames an STL, which must stay an .stl', async () => {
    await library({ 'orc.stl': 'orc' });
    const orc = fileByPath(db, 'orc.stl');

    await expect(renamePath(ctx(), 'orc.stl', 'orc.obj')).rejects.toThrow(/must end in .stl/);
    await renamePath(ctx(), 'orc.stl', 'Orc Warrior.stl');
    expect(fileByPath(db, 'Orc Warrior.stl').id).toBe(orc.id);
  });

  it('allows changing only the case of a name', async () => {
    await library({ 'orc.stl': 'orc' });
    await renamePath(ctx(), 'orc.stl', 'Orc.stl');
    expect(fileByPath(db, 'Orc.stl')).toBeDefined();
  });

  it('renames a Model’s folder, and search finds the new name', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const model = markModel(db, root, 'dragon');

    await renamePath(ctx(), 'dragon', 'Red Dragon');

    expect(modelByPath(db, 'Red Dragon').id).toBe(model.id);
    expect(fileByPath(db, 'Red Dragon/body.stl').modelId).toBe(model.id);
    expect((await searchItems(ctx(), 'red')).items.map((i) => i.name)).toEqual(['Red Dragon']);
  });
});

describe('markModels', () => {
  it('marks every folder or none', async () => {
    await library({ 'a/x.stl': 'x', 'b/y.stl': 'y' });
    await mkdir(path.join(root, 'empty'));

    expect(() => markModels(ctx(), ['a', 'empty'])).toThrow(/no STLs/);
    expect(db.select().from(models).all()).toEqual([]);

    markModels(ctx(), ['a', 'b']);
    expect(
      db
        .select()
        .from(models)
        .all()
        .map((m) => m.path)
        .sort(),
    ).toEqual(['a', 'b']);
  });

  it('refuses nesting within one batch', async () => {
    await library({ 'a/b/x.stl': 'x' });
    expect(() => markModels(ctx(), ['a', 'a/b'])).toThrow(/contains|inside/);
  });

  it('previews without marking, warning about tags that will move', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/tail.stl': 'tail' });
    addTag(db, { fileId: fileByPath(db, 'dragon/body.stl').id }, 'miniature');

    expect(markModels(ctx(), ['dragon'], { preview: true })).toEqual([
      '1 STL in dragon has tags or photos. They will move to the new Model.',
    ]);
    expect(db.select().from(models).all()).toEqual([]);
    expect(tagNames(db, { fileId: fileByPath(db, 'dragon/body.stl').id })).toEqual(['miniature']);
  });
});

describe('unmark', () => {
  it('previews what happens to tags and photos, without changing anything', async () => {
    await library({ 'dragon/body.stl': 'a big body', 'dragon/tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');
    addTag(db, { modelId: model.id }, 'miniature');
    addPhoto(db, { modelId: model.id }, 'painted.jpg');

    expect(unmark(ctx(), model.id, { preview: true })).toEqual([
      'Each of its 2 STLs will get the Model’s tags: #miniature.',
      'Its 1 photo will go to its largest STL, body.stl.',
    ]);
    expect(modelByPath(db, 'dragon')).toBeDefined();

    unmark(ctx(), model.id);
    expect(db.select().from(models).all()).toEqual([]);
  });
});

describe('routes', () => {
  it('runs operations, reporting broken rules as 400 and telling open tabs about real changes', async () => {
    await library({ 'orc.stl': 'orc', 'minis/.keep': '' });
    const events = new LibraryEvents();
    const seen: unknown[] = [];
    events.on((e) => seen.push(e));
    const app = await buildApp({ ...ctx(), events });
    const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

    const previewed = await post('/api/move', { paths: ['orc.stl'], to: 'minis', preview: true });
    expect([previewed.statusCode, previewed.json<OperationResult>()]).toEqual([200, { warnings: [] }]);
    expect(seen).toEqual([]);

    expect((await post('/api/move', { paths: ['orc.stl'], to: 'minis' })).statusCode).toBe(200);
    expect(seen).toEqual([{ type: 'changed' }]);
    expect(onDisk('minis/orc.stl')).toBe(true);

    const broken = await post('/api/rename', { path: 'minis/orc.stl', name: '../escape.stl' });
    expect([broken.statusCode, broken.json<{ error: string }>().error]).toEqual([
      400,
      'Not a valid name: “../escape.stl”',
    ]);
    expect((await post('/api/move', { paths: [], to: 'minis' })).statusCode).toBe(400);
    expect((await post('/api/folders', { name: 'new' })).statusCode).toBe(400);
    expect((await post('/api/folders', { parent: '', name: 'new' })).statusCode).toBe(201);
  });
});
