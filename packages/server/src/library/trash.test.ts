import { eq } from 'drizzle-orm';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { files, models, tags } from '../db/schema.js';
import { listFolder, modelDetail, type LibraryContext } from './browse.js';
import { setCover } from './covers.js';
import { markModel } from './models.js';
import { renamePath } from './organize.js';
import { fileGone, fileSeen } from './sync.js';
import { addPhoto, addTag, fileByPath, itemOf, modelByPath, put, tagNames } from './test-utils.js';
import { cleanUp, listTrash, restore, trashPaths } from './trash.js';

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

const onDisk = (rel: string) => existsSync(path.join(root, rel));
const names = async (folder: string) => (await listFolder(ctx, folder))!.items.map((i) => i.name);
const entry = (name: string) => listTrash(ctx).find((e) => e.name === name)!;
const trashFolders = () =>
  existsSync(path.join(ctx.dataDir, 'trash')) ? readdirSync(path.join(ctx.dataDir, 'trash')) : [];

describe('trash and restore', () => {
  it('moves a Standalone STL to the Trash with its tags, and restores it', async () => {
    await library({ 'minis/orc.stl': 'orc', 'minis/elf.stl': 'elf' });
    const id = fileByPath(db, 'minis/orc.stl').id;
    addTag(db, { fileId: id }, 'miniature');

    await trashPaths(ctx, ['minis/orc.stl']);

    expect(onDisk('minis/orc.stl')).toBe(false);
    expect(await names('minis')).toEqual(['elf.stl']);
    expect(listTrash(ctx)).toEqual([
      expect.objectContaining({
        kind: 'stl',
        name: 'orc.stl',
        originalPath: 'minis/orc.stl',
        size: 3,
        stlCount: 1,
        modelName: null,
      }),
    ]);
    // The watcher's 'unlink' for the old path finds nothing to change.
    fileGone(db, 'minis/orc.stl');
    expect(db.select().from(files).where(eq(files.id, id)).get()?.trashId).not.toBeNull();

    const result = await restore(ctx, entry('orc.stl').id);

    expect(result).toEqual({ path: 'minis/orc.stl', warnings: [] });
    expect(await readFile(path.join(root, 'minis/orc.stl'), 'utf8')).toBe('orc');
    expect(await names('minis')).toEqual(['elf.stl', 'orc.stl']);
    expect(fileByPath(db, 'minis/orc.stl').id).toBe(id);
    expect(tagNames(db, { fileId: id })).toEqual(['miniature']);
    expect([listTrash(ctx), trashFolders()]).toEqual([[], []]);
  });

  it('moves a whole Model folder, images too, and restores its tags, photos and Cover', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/arms/left.stl': 'left', 'dragon/render.png': 'png' });
    const m = markModel(db, root, 'dragon');
    addTag(db, { modelId: m.id }, 'dragon');
    addPhoto(db, { modelId: m.id }, 'painted.jpg');
    await setCover(ctx, itemOf(db, { modelId: m.id })!.id, { kind: 'image', path: 'dragon/render.png' });

    await trashPaths(ctx, ['dragon']);

    expect(onDisk('dragon')).toBe(false);
    expect(await names('')).toEqual([]);
    expect(await modelDetail(ctx, m.id)).toBeNull();
    expect(entry('dragon')).toMatchObject({ kind: 'model', stlCount: 2, size: 8 });

    await restore(ctx, entry('dragon').id);

    const detail = (await modelDetail(ctx, m.id))!;
    expect(detail.parts.map((p) => p.partPath)).toEqual(['arms/left.stl', 'body.stl']);
    expect(detail.item.tags).toEqual(['dragon']);
    expect(detail.photos).toHaveLength(1);
    expect(detail.cover).toEqual({ kind: 'image', path: 'dragon/render.png' });
  });

  it('restores a Part into its Model’s folder, even after the Model was renamed', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/arms/left.stl': 'left' });
    const m = markModel(db, root, 'dragon');

    const warnings = await trashPaths(ctx, ['dragon/arms/left.stl']);
    expect(warnings).toContain('left.stl will leave the Model dragon until it’s restored.');
    expect((await modelDetail(ctx, m.id))!.parts.map((p) => p.partPath)).toEqual(['body.stl']);
    expect(entry('left.stl')).toMatchObject({ kind: 'part', modelName: 'dragon' });

    await renamePath(ctx, 'dragon', 'Red Dragon');
    const result = await restore(ctx, entry('left.stl').id);

    expect(result.path).toBe('Red Dragon/arms/left.stl');
    expect(fileByPath(db, 'Red Dragon/arms/left.stl').modelId).toBe(m.id);
  });

  it('restores a Part’s Model first when the Model is in the Trash too', async () => {
    await library({ 'goblin/body.stl': 'body', 'goblin/weapons/axe.stl': 'axe' });
    const m = markModel(db, root, 'goblin');
    await trashPaths(ctx, ['goblin/weapons/axe.stl']);
    await trashPaths(ctx, ['goblin']);

    const result = await restore(ctx, entry('axe.stl').id);

    expect(result).toEqual({ path: 'goblin/weapons/axe.stl', warnings: ['Its Model goblin was restored too.'] });
    expect((await modelDetail(ctx, m.id))!.parts.map((p) => p.partPath)).toEqual(['body.stl', 'weapons/axe.stl']);
    expect(listTrash(ctx)).toEqual([]);
  });

  it('adds “(restored)” when the original place is taken', async () => {
    await library({ 'orc.stl': 'old', 'dragon/body.stl': 'body' });
    markModel(db, root, 'dragon');
    await trashPaths(ctx, ['orc.stl', 'dragon']);
    await library({ 'orc.stl': 'new', 'dragon/other.stl': 'other' });

    expect(await restore(ctx, entry('orc.stl').id)).toEqual({
      path: 'orc (restored).stl',
      warnings: ['orc.stl was taken, so it was restored as orc (restored).stl.'],
    });
    expect((await restore(ctx, entry('dragon').id)).path).toBe('dragon (restored)');
    expect(modelByPath(db, 'dragon (restored)')).toBeDefined();
    expect(await readFile(path.join(root, 'orc.stl'), 'utf8')).toBe('new');
  });

  it('won’t restore a Model inside a folder that has since become a Model', async () => {
    await library({ 'fantasy/dragon/body.stl': 'body', 'fantasy/orc.stl': 'orc' });
    markModel(db, root, 'fantasy/dragon');
    await trashPaths(ctx, ['fantasy/dragon']);
    markModel(db, root, 'fantasy');

    await expect(restore(ctx, entry('dragon').id)).rejects.toThrow(/Models can’t contain Models/);
    expect(listTrash(ctx)).toHaveLength(1);
  });

  it('previews without changing anything, and covers Parts of a Model in the same batch', async () => {
    await library({ 'dragon/body.stl': 'body', 'orc.stl': 'orc' });
    markModel(db, root, 'dragon');

    const warnings = await trashPaths(ctx, ['dragon', 'dragon/body.stl', 'orc.stl'], { preview: true });

    expect(warnings).toEqual([
      '2 items (2 STLs, 7 B) will go to the Trash, with tags and photos. You can restore from the Trash until you clean up.',
    ]);
    expect([onDisk('dragon/body.stl'), listTrash(ctx)]).toEqual([true, []]);
    await trashPaths(ctx, ['dragon', 'dragon/body.stl', 'orc.stl']);
    expect(
      listTrash(ctx)
        .map((e) => e.name)
        .sort(),
    ).toEqual(['dragon', 'orc.stl']);
  });

  it('refuses paths that aren’t folders, Models or STLs, and folders inside a Model', async () => {
    await library({ 'plain/notes.txt': 'txt', 'dragon/arms/left.stl': 'l', 'dragon/body.stl': 'b' });
    markModel(db, root, 'dragon');
    await expect(trashPaths(ctx, ['plain/notes.txt'])).rejects.toThrow(/isn’t a folder, a Model or an STL/);
    await expect(trashPaths(ctx, ['nowhere'])).rejects.toThrow(/isn’t a folder, a Model or an STL/);
    await expect(trashPaths(ctx, ['dragon/arms'])).rejects.toThrow(/inside the Model dragon/);
    await expect(trashPaths(ctx, ['.stl-wrangler/library.db'])).rejects.toThrow(/Not a usable path/);
    await expect(trashPaths(ctx, ['.stl-wrangler'])).rejects.toThrow(/Not a usable path/);
    await expect(trashPaths(ctx, ['../outside.stl'])).rejects.toThrow(/Not a usable path/);
  });

  it('moves a plain folder with its STLs, Models and other files, and restores them all', async () => {
    await library({
      'terrain/hill.stl': 'hill',
      'terrain/readme.txt': 'text',
      'terrain/ruins/wall.stl': 'wall',
      'terrain/ruins/tower.stl': 'tower',
      'terrain/ruins/render.png': 'png',
      'keep.stl': 'keep',
    });
    const ruins = markModel(db, root, 'terrain/ruins');
    addTag(db, { fileId: fileByPath(db, 'terrain/hill.stl').id }, 'scenery');
    addTag(db, { modelId: ruins.id }, 'ruins');

    const warnings = await trashPaths(ctx, ['terrain'], { preview: true });
    expect(warnings.join(' ')).toMatch(/terrain \(3 STLs, .*\) will go to the Trash/);
    expect(warnings.join(' ')).toMatch(/everything in them/);
    expect(onDisk('terrain')).toBe(true);

    await trashPaths(ctx, ['terrain']);
    expect(onDisk('terrain')).toBe(false);
    expect(await names('')).toEqual(['keep.stl']);
    expect(listTrash(ctx)).toEqual([expect.objectContaining({ kind: 'folder', name: 'terrain', stlCount: 3 })]);
    expect(await modelDetail(ctx, ruins.id)).toBeNull();

    const { path: back } = await restore(ctx, entry('terrain').id);
    expect(back).toBe('terrain');
    expect(onDisk('terrain/readme.txt') && onDisk('terrain/ruins/render.png')).toBe(true);
    expect(await names('terrain')).toEqual(['hill.stl', 'ruins']);
    expect(modelByPath(db, 'terrain/ruins')?.id).toBe(ruins.id);
    expect((await modelDetail(ctx, ruins.id))!.parts.map((p) => p.partPath)).toEqual(['tower.stl', 'wall.stl']);
    expect(tagNames(db, { fileId: fileByPath(db, 'terrain/hill.stl').id })).toEqual(['scenery']);
    expect(tagNames(db, { modelId: ruins.id })).toEqual(['ruins']);
    expect(listTrash(ctx)).toEqual([]);
    expect(trashFolders()).toEqual([]);
  });

  it('won’t restore a folder holding Models inside what has since become a Model', async () => {
    await library({ 'box/set/ruins/wall.stl': 'wall', 'box/loose.stl': 'loose' });
    markModel(db, root, 'box/set/ruins');
    await trashPaths(ctx, ['box/set']);
    markModel(db, root, 'box');
    await expect(restore(ctx, entry('set').id)).rejects.toThrow(/can’t go back inside the Model box/);
  });

  it('never re-links a trashed STL to a copy that appears elsewhere', async () => {
    await library({ 'orc.stl': 'orc' });
    const id = fileByPath(db, 'orc.stl').id;
    addTag(db, { fileId: id }, 'miniature');
    await trashPaths(ctx, ['orc.stl']);

    await library({ 'copies/orc.stl': 'orc' });

    expect(fileByPath(db, 'copies/orc.stl').id).not.toBe(id);
    expect(tagNames(db, { fileId: fileByPath(db, 'copies/orc.stl').id })).toEqual([]);
    expect(entry('orc.stl')).toBeDefined();
  });

  it('lets a Part that was Missing when its Model was trashed come back as a Standalone STL', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/wing.stl': 'wing' });
    markModel(db, root, 'dragon');
    await rm(path.join(root, 'dragon/wing.stl'));
    fileGone(db, 'dragon/wing.stl');
    await trashPaths(ctx, ['dragon']);

    await library({ 'elsewhere/wing.stl': 'wing' });

    expect(await names('elsewhere')).toEqual(['wing.stl']);
  });
});

describe('clean-up', () => {
  it('deletes the Trash and long-Missing STLs for good, and says what it removed', async () => {
    await library({ 'orc.stl': 'orc', 'elf.stl': 'elf', 'gone-long.stl': 'a', 'gone-recent.stl': 'b' });
    addTag(db, { fileId: fileByPath(db, 'orc.stl').id }, 'only-on-orc');
    addPhoto(db, { fileId: fileByPath(db, 'orc.stl').id }, 'orc-photo.jpg');
    await mkdir(path.join(ctx.dataDir, 'photos'));
    await writeFile(path.join(ctx.dataDir, 'photos', 'orc-photo.jpg'), 'jpg');
    await trashPaths(ctx, ['orc.stl']);
    const now = new Date();
    fileGone(db, 'gone-long.stl', new Date(now.getTime() - 31 * 86_400_000));
    fileGone(db, 'gone-recent.stl', new Date(now.getTime() - 29 * 86_400_000));

    const expected = { trashEntries: 1, trashBytes: 3, missingStls: 1, missingModels: 0, missingDays: 30 };
    expect(await cleanUp(ctx, { preview: true, now })).toEqual(expected);
    expect(listTrash(ctx)).toHaveLength(1);

    expect(await cleanUp(ctx, { now })).toEqual(expected);

    expect([listTrash(ctx), trashFolders()]).toEqual([[], []]);
    expect(
      db
        .select({ path: files.path })
        .from(files)
        .all()
        .map((f) => f.path)
        .sort(),
    ).toEqual(['elf.stl', 'gone-recent.stl']);
    expect(db.select().from(tags).all()).toEqual([]);
    expect(readdirSync(path.join(ctx.dataDir, 'photos'))).toEqual([]);
  });

  it('forgets Models Missing for too long', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const m = markModel(db, root, 'dragon');
    const now = new Date();
    db.update(models)
      .set({ missingSince: new Date(now.getTime() - 40 * 86_400_000) })
      .where(eq(models.id, m.id))
      .run();

    expect((await cleanUp(ctx, { now })).missingModels).toBe(1);
    expect(db.select().from(models).all()).toEqual([]);
  });
});

describe('trash routes', () => {
  it('trashes, lists, restores and cleans up over HTTP', async () => {
    await library({ 'orc.stl': 'orc' });
    const app = await buildApp(ctx);

    const preview = await app.inject({
      method: 'POST',
      url: '/api/trash',
      payload: { paths: ['orc.stl'], preview: true },
    });
    expect([preview.statusCode, onDisk('orc.stl')]).toEqual([200, true]);
    expect((await app.inject({ method: 'POST', url: '/api/trash', payload: { paths: ['orc.stl'] } })).statusCode).toBe(
      200,
    );
    const [e] = (await app.inject('/api/trash')).json<{ id: number }[]>();
    expect((await app.inject('/api/cleanup')).json()).toMatchObject({ trashEntries: 1 });

    const restored = await app.inject({ method: 'POST', url: `/api/trash/${e!.id}/restore` });
    expect(restored.json()).toEqual({ path: 'orc.stl', warnings: [] });
    expect((await app.inject({ method: 'POST', url: `/api/trash/${e!.id}/restore` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/trash', payload: { paths: [] } })).statusCode).toBe(400);

    await app.inject({ method: 'POST', url: '/api/trash', payload: { paths: ['orc.stl'] } });
    expect((await app.inject({ method: 'POST', url: '/api/cleanup' })).json()).toMatchObject({
      trashEntries: 1,
      trashBytes: 3,
    });
    expect((await app.inject('/api/trash')).json()).toEqual([]);
  });
});
