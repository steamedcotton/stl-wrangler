import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db/client.js';
import { files, items, models } from '../db/schema.js';
import { DomainError } from './errors.js';
import { folderGone, folderSeen, markModel, settleModels, unmarkModel } from './models.js';
import { fileGone, fileSeen, markVanished } from './sync.js';
import { addPhoto, addTag, fileByPath, itemOf, modelByPath, photoNames, put, tagNames } from './test-utils.js';

let root: string;
let db: Db;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  db = openDb(':memory:');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Writes files and reports each to sync, as the watcher's scan would. */
async function library(contents: Record<string, string>) {
  for (const [rel, body] of Object.entries(contents)) {
    await put(root, rel, body);
    await fileSeen(db, root, rel);
  }
}

/** Moves a folder on disk and replays the watcher events for it. */
async function moveFolderOutsideApp(from: string, to: string) {
  const moved = db
    .select()
    .from(files)
    .all()
    .filter((f) => f.path.startsWith(from + '/'));
  await rename(path.join(root, from), path.join(root, to));
  folderGone(db, from);
  for (const f of moved) fileGone(db, f.path);
  folderSeen(db, to);
  for (const f of moved) await fileSeen(db, root, to + f.path.slice(from.length));
  settleModels(db, root);
}

describe('markModel', () => {
  it('turns the folder’s STLs into Parts and gives the Model their tags and photos', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/arms/left.stl': 'left', 'dragon/wings.stl': 'wings' });
    const body = fileByPath(db, 'dragon/body.stl');
    const left = fileByPath(db, 'dragon/arms/left.stl');
    addTag(db, { fileId: body.id }, 'miniature');
    addTag(db, { fileId: left.id }, 'miniature');
    addTag(db, { fileId: left.id }, 'dnd');
    addPhoto(db, { fileId: body.id }, 'painted.jpg');

    const model = markModel(db, root, 'dragon');

    expect(
      db
        .select()
        .from(files)
        .all()
        .every((f) => f.modelId === model.id),
    ).toBe(true);
    expect(db.select().from(items).all()).toEqual([expect.objectContaining({ modelId: model.id, fileId: null })]);
    expect(tagNames(db, { modelId: model.id })).toEqual(['dnd', 'miniature']);
    expect(photoNames(db, { modelId: model.id })).toEqual(['painted.jpg']);
  });

  it('leaves STLs outside the folder alone, including folders with a similar name', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragonfly.stl': 'fly', 'dragonfly/wing.stl': 'wing' });
    markModel(db, root, 'dragon');

    expect(fileByPath(db, 'dragonfly.stl').modelId).toBeNull();
    expect(fileByPath(db, 'dragonfly/wing.stl').modelId).toBeNull();
  });

  it('refuses the library root, nesting, empty folders and non-folders', async () => {
    await library({ 'a/b/part.stl': 'p', 'c/part.stl': 'q' });
    await put(root, 'empty/readme.txt', 'nothing printable');
    markModel(db, root, 'a/b');

    expect(() => markModel(db, root, '')).toThrow(DomainError);
    expect(() => markModel(db, root, 'a/b')).toThrow(/Already a Model/);
    expect(() => markModel(db, root, 'a')).toThrow(/contains the Model/);
    expect(() => markModel(db, root, 'empty')).toThrow(/no STLs/);
    expect(() => markModel(db, root, 'c/part.stl')).toThrow(/Not a folder/);
    expect(() => markModel(db, root, 'c/')).toThrow(/normalized/);
    expect(() => markModel(db, root, '../outside')).toThrow();
  });

  it('refuses a folder inside a Model', async () => {
    await library({ 'dragon/arms/left.stl': 'left' });
    markModel(db, root, 'dragon');

    expect(() => markModel(db, root, 'dragon/arms')).toThrow(/inside the Model/);
  });
});

describe('Parts follow the disk', () => {
  it('makes an STL added inside a Model a Part', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const model = markModel(db, root, 'dragon');
    await library({ 'dragon/tail.stl': 'tail' });

    expect(fileByPath(db, 'dragon/tail.stl').modelId).toBe(model.id);
    expect(itemOf(db, { fileId: fileByPath(db, 'dragon/tail.stl').id })).toBeUndefined();
  });

  it('merges a Standalone STL’s tags into the Model when it is moved into the folder', async () => {
    await library({ 'dragon/body.stl': 'body', 'tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');
    const tail = fileByPath(db, 'tail.stl');
    addTag(db, { fileId: tail.id }, 'dnd');

    await rename(path.join(root, 'tail.stl'), path.join(root, 'dragon/tail.stl'));
    fileGone(db, 'tail.stl');
    await fileSeen(db, root, 'dragon/tail.stl');

    expect(fileByPath(db, 'dragon/tail.stl')).toMatchObject({ id: tail.id, modelId: model.id });
    expect(tagNames(db, { modelId: model.id })).toEqual(['dnd']);
  });

  it('makes a Part moved out of the Model a Standalone STL with no tags', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');
    addTag(db, { modelId: model.id }, 'miniature');

    await rename(path.join(root, 'dragon/tail.stl'), path.join(root, 'tail.stl'));
    fileGone(db, 'dragon/tail.stl');
    await fileSeen(db, root, 'tail.stl');

    const tail = fileByPath(db, 'tail.stl');
    expect(tail.modelId).toBeNull();
    expect(itemOf(db, { fileId: tail.id })).toBeDefined();
    expect(tagNames(db, { fileId: tail.id })).toEqual([]);
    expect(tagNames(db, { modelId: model.id })).toEqual(['miniature']);
  });
});

describe('unmarkModel', () => {
  it('copies the Model’s tags to every Part and gives its photos to the largest one', async () => {
    await library({ 'dragon/body.stl': 'a much bigger body', 'dragon/tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');
    addTag(db, { modelId: model.id }, 'miniature');
    addPhoto(db, { modelId: model.id }, 'painted.jpg');

    unmarkModel(db, model.id);

    const body = fileByPath(db, 'dragon/body.stl');
    const tail = fileByPath(db, 'dragon/tail.stl');
    expect(db.select().from(models).all()).toEqual([]);
    expect([body.modelId, tail.modelId]).toEqual([null, null]);
    expect(tagNames(db, { fileId: body.id })).toEqual(['miniature']);
    expect(tagNames(db, { fileId: tail.id })).toEqual(['miniature']);
    expect(photoNames(db, { fileId: body.id })).toEqual(['painted.jpg']);
    expect(photoNames(db, { fileId: tail.id })).toEqual([]);
  });

  it('refuses a Missing Model', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const model = markModel(db, root, 'dragon');
    folderGone(db, 'dragon');

    expect(() => unmarkModel(db, model.id)).toThrow(/Missing/);
  });
});

describe('re-linking a Model moved outside the app', () => {
  it('follows the folder to its new place, keeping its tags', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/arms/left.stl': 'left' });
    const model = markModel(db, root, 'dragon');
    addTag(db, { modelId: model.id }, 'miniature');
    await put(root, 'minis/.keep', '');

    await moveFolderOutsideApp('dragon', 'minis/dragon');

    expect(modelByPath(db, 'minis/dragon')).toMatchObject({ id: model.id, missingSince: null, relinkPath: null });
    expect(fileByPath(db, 'minis/dragon/arms/left.stl').modelId).toBe(model.id);
    expect(tagNames(db, { modelId: model.id })).toEqual(['miniature']);
  });

  it('follows a renamed folder', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');

    await moveFolderOutsideApp('dragon', 'Red Dragon (v2)');

    expect(modelByPath(db, 'Red Dragon (v2)')).toMatchObject({ id: model.id, missingSince: null });
  });

  it('works when the folder moved while the app was closed', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');

    await rename(path.join(root, 'dragon'), path.join(root, 'wyrm'));
    markVanished(db, root);
    await fileSeen(db, root, 'wyrm/body.stl');
    await fileSeen(db, root, 'wyrm/tail.stl');
    settleModels(db, root);

    expect(modelByPath(db, 'wyrm')).toMatchObject({ id: model.id, missingSince: null });
  });

  it('leaves the Model Missing and makes scattered Parts Standalone', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/tail.stl': 'tail' });
    const model = markModel(db, root, 'dragon');
    addTag(db, { modelId: model.id }, 'miniature');

    await put(root, 'one/body.stl', 'body');
    await put(root, 'two/tail.stl', 'tail');
    await rm(path.join(root, 'dragon'), { recursive: true });
    folderGone(db, 'dragon');
    fileGone(db, 'dragon/body.stl');
    fileGone(db, 'dragon/tail.stl');
    await fileSeen(db, root, 'one/body.stl');
    await fileSeen(db, root, 'two/tail.stl');
    settleModels(db, root);

    expect(db.select().from(models).get()?.missingSince).toBeInstanceOf(Date);
    for (const p of ['one/body.stl', 'two/tail.stl']) {
      const f = fileByPath(db, p);
      expect(f.modelId).toBeNull();
      expect(itemOf(db, { fileId: f.id })).toBeDefined();
    }
    expect(tagNames(db, { modelId: model.id })).toEqual(['miniature']);
  });

  it('comes back when its folder reappears at the same path', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const model = markModel(db, root, 'dragon');
    folderGone(db, 'dragon');
    folderSeen(db, 'dragon');

    expect(modelByPath(db, 'dragon')).toMatchObject({ id: model.id, missingSince: null });
  });
});
