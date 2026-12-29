import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/client.js';
import { listFolder, modelDetail, setDetail, type LibraryContext } from './browse.js';
import { setCover } from './covers.js';
import { folderGone, markModel, markSet, settleModels } from './models.js';
import { markSetOp, movePaths, renamePath, unmarkSetOp } from './organize.js';
import { searchItems } from './search.js';
import { fileGone, fileSeen } from './sync.js';
import { addPhoto, addTag, fileByPath, itemOf, modelByPath, photoNames, put, tagNames } from './test-utils.js';
import { listTrash, restore, trashPaths } from './trash.js';

let root: string;
let db: Db;
let ctx: LibraryContext;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  const dataDir = path.join(root, '.stl-wrangler');
  await mkdir(dataDir);
  db = openDb(':memory:');
  ctx = { db, libraryRoot: root, dataDir };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function library(contents: Record<string, string>) {
  for (const [rel, body] of Object.entries(contents)) {
    await put(root, rel, body);
    if (rel.endsWith('.stl')) await fileSeen(db, root, rel);
  }
}

/** Packaged like a real release: renders apart, Models one or two levels down, kits inside Models, loose weapons. */
async function tideSet() {
  await library({
    'tide/0Renders/Square/all.png': 'png',
    'tide/Aegiros/body.stl': 'aegiros body',
    'tide/Aegiros/base.stl': 'aegiros base',
    'tide/Mirmidons/Mirmidon A/base.stl': 'a base',
    'tide/Mirmidons/Mirmidon A/Kit I/blade.stl': 'a blade',
    'tide/Mirmidons/Mirmidon A/Kit II/harpoon.stl': 'a harpoon',
    'tide/Mirmidons/Mirmidon B/base.stl': 'b base',
    'tide/Riders/Rider A/shark.stl': 'shark',
    'tide/Weapons/trident.stl': 'trident',
    'tide/terms.stl': 'loose at the top',
  });
  const aegiros = markModel(db, root, 'tide/Aegiros');
  const rider = markModel(db, root, 'tide/Riders/Rider A');
  const set = markSet(db, root, 'tide');
  return { set, aegiros, rider };
}

describe('marking', () => {
  it('marks a folder holding Models, which stay Models with their tags', async () => {
    await library({ 'tide/Aegiros/body.stl': 'b', 'tide/loose.stl': 'l' });
    const m = markModel(db, root, 'tide/Aegiros');
    addTag(db, { modelId: m.id }, 'giant');
    const set = markSet(db, root, 'tide');
    expect(set.kind).toBe('set');
    expect(tagNames(db, { modelId: m.id })).toEqual(['giant']);
    expect(fileByPath(db, 'tide/Aegiros/body.stl').modelId).toBe(m.id);
    expect(fileByPath(db, 'tide/loose.stl').modelId).toBeNull();
  });

  it('refuses Sets inside Models or Sets, Sets holding Sets, and Models holding Sets', async () => {
    await library({
      'dragon/arms/left.stl': 'l',
      'tide/Aegiros/body.stl': 'b',
      'tide/more/x.stl': 'x',
      'box/inner/y.stl': 'y',
      'empty/readme.txt': 't',
    });
    markModel(db, root, 'dragon');
    expect(() => markSet(db, root, 'dragon/arms')).toThrow(/inside the Model dragon/);
    expect(() => markSet(db, root, 'dragon')).toThrow(/is a Model: unmark it first/);
    markSet(db, root, 'tide');
    expect(() => markSet(db, root, 'tide')).toThrow(/Already a Model Set/);
    expect(() => markSet(db, root, 'tide/more')).toThrow(/inside the Model Set tide/);
    markSet(db, root, 'box/inner');
    expect(() => markSet(db, root, 'box')).toThrow(/contains the Model Set box\/inner/);
    expect(() => markModel(db, root, 'box')).toThrow(/contains the Model Set box\/inner/);
    expect(() => markModel(db, root, 'tide')).toThrow(/is a Model Set: unmark it first/);
    expect(() => markSet(db, root, 'empty')).toThrow(/has no STLs/);
    expect(() => markSet(db, root, '')).toThrow();
    // Models inside a Set are fine.
    expect(markModel(db, root, 'tide/Aegiros').kind).toBe('model');
  });

  it('passes the folder’s chosen Cover to the Set', async () => {
    await library({ 'tide/a.stl': 'a', 'tide/renders/all.png': 'png' });
    const { setFolderCover } = await import('./covers.js');
    await setFolderCover(ctx, 'tide', 'tide/renders/all.png');
    const set = markSet(db, root, 'tide');
    expect((await setDetail(ctx, set.id))!.cover).toEqual({ kind: 'image', path: 'tide/renders/all.png' });
  });
});

describe('browsing', () => {
  it('shows the Set as a card with counts, and its folder as a page with a Set header', async () => {
    const { set } = await tideSet();
    const top = await listFolder(ctx, '');
    expect(top!.folders).toEqual([]);
    expect(top!.items).toEqual([
      expect.objectContaining({
        kind: 'set',
        modelId: set.id,
        name: 'tide',
        partCount: 9,
        modelCount: 2,
        inSet: null,
        coverUrl: '/api/images?path=tide%2F0Renders%2FSquare%2Fall.png',
      }),
    ]);

    const page = await listFolder(ctx, 'tide');
    expect(page!.setId).toBe(set.id);
    expect(page!.setItemId).toBe(itemOf(db, { modelId: set.id })!.id);
    expect(page!.modelId).toBeNull();
    expect(page!.items.map((i) => [i.kind, i.name, i.inSet?.name])).toEqual([
      ['model', 'Aegiros', 'tide'],
      ['stl', 'terms.stl', 'tide'],
    ]);
    // Subfolders of a Set are ordinary folder pages.
    expect((await listFolder(ctx, 'tide/Riders'))!.setId).toBeNull();
    // They say which Set they're in, even with only folders in them; the Set's own folder doesn't.
    expect((await listFolder(ctx, 'tide/Mirmidons'))!.inSet).toEqual({ id: set.id, name: 'tide', path: 'tide' });
    expect(page!.inSet).toBeNull();
    expect(top!.inSet).toBeNull();
    expect(await modelDetail(ctx, set.id)).toBeNull();
  });

  it('suggests the shallowest folders with loose STLs, leaving out Models and the Set’s own folder', async () => {
    const { set } = await tideSet();
    const detail = (await setDetail(ctx, set.id))!;
    expect(detail.looseStlCount).toBe(6);
    expect(detail.suggestions).toEqual([
      { path: 'tide/Mirmidons/Mirmidon A', stlCount: 3 },
      { path: 'tide/Mirmidons/Mirmidon B', stlCount: 1 },
      { path: 'tide/Weapons', stlCount: 1 },
    ]);
    expect(detail.models.map((m) => m.setPath)).toEqual(['Aegiros', 'Riders/Rider A']);
  });

  it('finds the Set by its own name, and keeps its tags to itself', async () => {
    const { set, aegiros } = await tideSet();
    addTag(db, { modelId: set.id }, 'sea');
    const byName = await searchItems(ctx, 'tide');
    expect(byName.items.map((i) => [i.kind, i.name])).toEqual([['set', 'tide']]);
    const byTag = await searchItems(ctx, '#sea');
    expect(byTag.items.map((i) => i.name)).toEqual(['tide']);
    expect((await searchItems(ctx, 'aegiros')).items[0]).toMatchObject({
      modelId: aegiros.id,
      inSet: { name: 'tide' },
    });
  });
});

describe('Covers', () => {
  it('uses a chosen Model’s Cover, an image anywhere inside, and lets go of a Model that leaves', async () => {
    const { set, rider } = await tideSet();
    const itemId = itemOf(db, { modelId: set.id })!.id;
    await setCover(ctx, itemId, { kind: 'model', modelId: rider.id });
    expect((await setDetail(ctx, set.id))!.cover).toEqual({ kind: 'model', modelId: rider.id });

    await movePaths(ctx, [{ from: 'tide/Riders/Rider A', to: 'Rider A' }]);
    const after = (await setDetail(ctx, set.id))!;
    expect(after.cover).toBeNull();
    expect(after.item.coverUrl).toBe('/api/images?path=tide%2F0Renders%2FSquare%2Fall.png');

    await put(root, 'tide/Mirmidons/Mirmidon A/Kit I/render.png', 'png');
    await setCover(ctx, itemId, { kind: 'image', path: 'tide/Mirmidons/Mirmidon A/Kit I/render.png' });
    expect((await setDetail(ctx, set.id))!.item.coverUrl).toBe(
      '/api/images?path=tide%2FMirmidons%2FMirmidon%20A%2FKit%20I%2Frender.png',
    );
  });

  it('refuses Parts, Models outside the Set, and Model choices for Models', async () => {
    const { set, aegiros } = await tideSet();
    await library({ 'elsewhere/x.stl': 'x' });
    const outside = markModel(db, root, 'elsewhere');
    const setItem = itemOf(db, { modelId: set.id })!.id;
    const part = fileByPath(db, 'tide/Aegiros/body.stl').id;
    await expect(setCover(ctx, setItem, { kind: 'part', fileId: part })).rejects.toThrow(/Only a Model can/);
    await expect(setCover(ctx, setItem, { kind: 'model', modelId: outside.id })).rejects.toThrow(/isn’t in this/);
    const modelItem = itemOf(db, { modelId: aegiros.id })!.id;
    await expect(setCover(ctx, modelItem, { kind: 'model', modelId: aegiros.id })).rejects.toThrow(/Only a Model Set/);
  });
});

describe('unmarking', () => {
  it('lists what is lost, deletes the Set’s own tags and photos, and leaves its Models alone', async () => {
    const { set, aegiros } = await tideSet();
    addTag(db, { modelId: set.id }, 'sea');
    addTag(db, { modelId: aegiros.id }, 'giant');
    addPhoto(db, { modelId: set.id }, 'army.jpg');
    const itemId = itemOf(db, { modelId: set.id })!.id;
    await setCover(ctx, itemId, { kind: 'image', path: 'tide/0Renders/Square/all.png' });

    const warnings = unmarkSetOp(ctx, set.id, { preview: true });
    expect(warnings.join(' ')).toMatch(/1 tag \(#sea\), its 1 Print Photo, its chosen Cover will be deleted/);
    expect(modelByPath(db, 'tide')).toBeDefined();

    unmarkSetOp(ctx, set.id);
    expect(modelByPath(db, 'tide')).toBeUndefined();
    expect(photoNames(db, { modelId: set.id })).toEqual([]);
    expect(tagNames(db, { modelId: aegiros.id })).toEqual(['giant']);
    // The chosen image is two levels down: too deep for a folder card, so it isn't kept.
    expect((await listFolder(ctx, ''))!.folders.map((f) => f.name)).toEqual(['tide']);
  });

  it('refuses to unmark a Set as a Model, or a Model as a Set', async () => {
    const { set, aegiros } = await tideSet();
    const { unmark } = await import('./organize.js');
    expect(() => unmark(ctx, set.id)).toThrow(/No Model with id/);
    expect(() => unmarkSetOp(ctx, aegiros.id)).toThrow(/No Model Set with id/);
  });
});

describe('moving and the Trash', () => {
  it('refuses to move a Set into a Model or another Set, but lets Models move in', async () => {
    const { set } = await tideSet();
    await library({ 'dragon/body.stl': 'd', 'other/x.stl': 'x', 'loose/y.stl': 'y' });
    markModel(db, root, 'dragon');
    markSetOp(ctx, 'other');
    await expect(movePaths(ctx, [{ from: 'tide', to: 'dragon/tide' }])).rejects.toThrow(
      /Models can’t contain Model Sets/,
    );
    await expect(movePaths(ctx, [{ from: 'tide', to: 'other/tide' }])).rejects.toThrow(
      /Model Sets can’t contain Model Sets/,
    );
    await movePaths(ctx, [{ from: 'dragon', to: 'tide/dragon' }]);
    expect((await setDetail(ctx, set.id))!.models.map((m) => m.setPath)).toContain('dragon');
    await renamePath(ctx, 'tide', 'tides');
    expect(modelByPath(db, 'tides').id).toBe(set.id);
  });

  it('goes to the Trash with its tags and comes back, but not inside another Set', async () => {
    const { set, aegiros } = await tideSet();
    addTag(db, { modelId: set.id }, 'sea');
    await trashPaths(ctx, ['tide']);
    expect(listTrash(ctx)).toEqual([expect.objectContaining({ kind: 'set', name: 'tide', stlCount: 9 })]);
    expect((await listFolder(ctx, ''))!.items).toEqual([]);

    const { path: back } = await restore(ctx, listTrash(ctx)[0]!.id);
    expect(back).toBe('tide');
    expect(tagNames(db, { modelId: set.id })).toEqual(['sea']);
    expect(modelByPath(db, 'tide/Aegiros').id).toBe(aegiros.id);

    // Trashed from inside a plain folder that has since become a Set: it can't go back there.
    await library({ 'box/tide/x.stl': 'x', 'box/other.stl': 'o' });
    markSet(db, root, 'box/tide');
    await trashPaths(ctx, ['box/tide']);
    markSet(db, root, 'box');
    const entry = listTrash(ctx).find((e) => e.originalPath === 'box/tide')!;
    await expect(restore(ctx, entry.id)).rejects.toThrow(/can’t go back inside the Model Set box/);
  });

  it('follows a Set moved outside the app, keeping its tags', async () => {
    const { set } = await tideSet();
    addTag(db, { modelId: set.id }, 'sea');
    const before = db
      .select()
      .from((await import('../db/schema.js')).files)
      .all();
    await rename(path.join(root, 'tide'), path.join(root, 'Tide Release'));
    folderGone(db, 'tide');
    for (const f of before) fileGone(db, f.path);
    for (const f of before) await fileSeen(db, root, f.path.replace(/^tide\//, 'Tide Release/'));
    settleModels(db, root);

    expect(modelByPath(db, 'Tide Release')?.id).toBe(set.id);
    expect(modelByPath(db, 'Tide Release')?.missingSince).toBeNull();
    expect(tagNames(db, { modelId: set.id })).toEqual(['sea']);
    expect((await listFolder(ctx, 'Tide Release'))!.setId).toBe(set.id);
  });
});

describe('routes', () => {
  it('marks, describes and unmarks a Set over HTTP, removing its photo files', async () => {
    const { buildApp } = await import('../app.js');
    const { existsSync } = await import('node:fs');
    await library({ 'tide/a/x.stl': 'x' });
    const app = await buildApp(ctx);

    const preview = await app.inject({ method: 'POST', url: '/api/sets', payload: { folder: 'tide', preview: true } });
    expect(preview.json()).toEqual({ warnings: [] });
    expect((await app.inject({ method: 'POST', url: '/api/sets', payload: { folder: 'tide' } })).statusCode).toBe(200);
    const set = modelByPath(db, 'tide');
    const detail = await app.inject(`/api/sets/${set.id}`);
    expect(detail.json()).toMatchObject({ item: { kind: 'set', name: 'tide' }, suggestions: [{ path: 'tide/a' }] });

    await put(ctx.dataDir, 'photos/army.jpg', 'jpg');
    addPhoto(db, { modelId: set.id }, 'army.jpg');
    const unmark = await app.inject({ method: 'POST', url: `/api/sets/${set.id}/unmark`, payload: {} });
    expect(unmark.statusCode, unmark.body).toBe(200);
    expect(existsSync(path.join(ctx.dataDir, 'photos/army.jpg'))).toBe(false);
    expect((await app.inject(`/api/sets/${set.id}`)).statusCode).toBe(404);
  });
});
