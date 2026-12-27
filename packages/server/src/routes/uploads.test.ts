import type { CommitUploadResult, StagedUpload } from '@stl-wrangler/shared';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { files } from '../db/schema.js';
import { markModel } from '../library/models.js';
import { fileSeen } from '../library/sync.js';
import { fileByPath, modelByPath, put } from '../library/test-utils.js';

let root: string;
let dataDir: string;
let db: Db;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  dataDir = path.join(root, '.stl-wrangler');
  await mkdir(dataDir);
  db = openDb(':memory:');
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

/** A multipart body like the browser sends: a `paths` field, then the files. */
async function multipart(uploads: Record<string, string>) {
  const form = new FormData();
  form.append('paths', JSON.stringify(Object.keys(uploads)));
  for (const [rel, body] of Object.entries(uploads)) form.append('file', new Blob([body]), path.posix.basename(rel));
  const request = new Request('http://localhost/', { method: 'POST', body: form });
  return {
    payload: Buffer.from(await request.arrayBuffer()),
    headers: { 'content-type': request.headers.get('content-type')! },
  };
}

async function stage(uploads: Record<string, string>, folder = '') {
  const app = await buildApp({ db, libraryRoot: root, dataDir });
  const res = await app.inject({
    method: 'POST',
    url: `/api/uploads?folder=${encodeURIComponent(folder)}`,
    ...(await multipart(uploads)),
  });
  expect(res.statusCode, res.body).toBe(200);
  const staged = res.json<StagedUpload>();
  const commit = async (body: object = {}, status = 200) => {
    const r = await app.inject({ method: 'POST', url: `/api/uploads/${staged.id}/commit`, payload: body });
    expect(r.statusCode, r.body).toBe(status);
    return r.json<CommitUploadResult & { error?: string }>();
  };
  const discard = () => app.inject({ method: 'DELETE', url: `/api/uploads/${staged.id}` });
  return { staged, commit, discard };
}

const stagingEntries = () => {
  const dir = path.join(dataDir, 'staging');
  return existsSync(dir) ? readdirSync(dir) : [];
};

describe('uploads', () => {
  it('stages files, then adds them to the folder with their records', async () => {
    await mkdir(path.join(root, 'minis'));
    const { staged, commit } = await stage({ 'orc.stl': 'solid orc', 'elf.stl': 'solid elf' }, 'minis');

    expect(staged.files.map((f) => [f.path, f.size, f.rejected, f.renamedTo])).toEqual([
      ['orc.stl', 9, null, null],
      ['elf.stl', 9, null, null],
    ]);
    expect(existsSync(path.join(root, 'minis/orc.stl'))).toBe(false);

    const result = await commit();
    expect(result).toEqual({ folder: 'minis', paths: ['minis/orc.stl', 'minis/elf.stl'], modelId: null });
    expect(await readFile(path.join(root, 'minis/orc.stl'), 'utf8')).toBe('solid orc');
    expect(fileByPath(db, 'minis/orc.stl').hash).toMatch(/^[0-9a-f]{16}$/);
    expect(stagingEntries()).toEqual([]);

    // The watcher's 'add' for the new file changes nothing.
    await fileSeen(db, root, 'minis/orc.stl');
    expect(db.select().from(files).all()).toHaveLength(2);
  });

  it('reports Duplicates in the library and within the upload', async () => {
    await library({ 'minis/orc.stl': 'solid orc' });
    const { staged } = await stage({ 'orc copy.stl': 'solid orc', 'a.stl': 'same', 'b.stl': 'same' });

    expect(staged.files.map((f) => [f.path, f.duplicates, f.duplicatesInUpload])).toEqual([
      ['orc copy.stl', ['minis/orc.stl'], []],
      ['a.stl', [], []],
      ['b.stl', [], ['a.stl']],
    ]);
  });

  it('renames a file whose name is taken instead of overwriting', async () => {
    await library({ 'orc.stl': 'old orc' });
    const { staged, commit } = await stage({ 'orc.stl': 'new orc' });

    expect(staged.files[0]?.renamedTo).toBe('orc (2).stl');
    await commit();
    expect(await readFile(path.join(root, 'orc.stl'), 'utf8')).toBe('old orc');
    expect(await readFile(path.join(root, 'orc (2).stl'), 'utf8')).toBe('new orc');
  });

  it('rejects files that are not STLs or have unusable paths, and keeps the rest', async () => {
    const { staged, commit } = await stage({
      'notes.txt': 'hi',
      '../escape.stl': 'x',
      '.hidden.stl': 'x',
      'ok.stl': 'ok',
    });

    expect(staged.files.map((f) => [f.path, f.rejected !== null])).toEqual([
      ['notes.txt', true],
      ['../escape.stl', true],
      ['.hidden.stl', true],
      ['ok.stl', false],
    ]);
    expect((await commit()).paths).toEqual(['ok.stl']);
    expect(existsSync(path.join(root, '..', 'escape.stl'))).toBe(false);
  });

  it('leaves out skipped files', async () => {
    const { commit } = await stage({ 'a.stl': 'a', 'b.stl': 'b' });
    expect((await commit({ skip: [0] })).paths).toEqual(['b.stl']);
  });

  it('uploads a dropped folder as a new Model, keeping its subfolders', async () => {
    const { commit } = await stage({ 'body.stl': 'body', 'arms/left.stl': 'left' });

    const result = await commit({ newModel: 'Red Dragon' });

    const model = modelByPath(db, 'Red Dragon');
    expect(result).toEqual({
      folder: 'Red Dragon',
      paths: ['Red Dragon/body.stl', 'Red Dragon/arms/left.stl'],
      modelId: model.id,
    });
    expect(fileByPath(db, 'Red Dragon/arms/left.stl').modelId).toBe(model.id);
  });

  it('adds files uploaded into a Model’s folder as Parts', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const model = markModel(db, root, 'dragon');
    const { commit } = await stage({ 'tail.stl': 'tail' }, 'dragon');

    await commit();
    expect(fileByPath(db, 'dragon/tail.stl').modelId).toBe(model.id);
  });

  it('refuses a new Model inside a Model, or with a name that is taken', async () => {
    await library({ 'dragon/body.stl': 'body', 'taken/x.stl': 'x' });
    markModel(db, root, 'dragon');

    const inside = await stage({ 'a.stl': 'a' }, 'dragon');
    expect((await inside.commit({ newModel: 'nested' }, 400)).error).toMatch(/inside the Model dragon/);
    const clash = await stage({ 'b.stl': 'b' });
    expect((await clash.commit({ newModel: 'taken' }, 400)).error).toMatch(/already exists/);
  });

  it('discards a staged upload', async () => {
    const { discard, commit } = await stage({ 'a.stl': 'a' });
    expect(stagingEntries()).toHaveLength(1);

    expect((await discard()).statusCode).toBe(204);
    expect(stagingEntries()).toEqual([]);
    expect((await commit({}, 400)).error).toMatch(/expired/);
  });

  it('refuses a destination outside the library or in the data folder', async () => {
    const app = await buildApp({ db, libraryRoot: root, dataDir });
    for (const folder of ['..', '.stl-wrangler', 'missing']) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/uploads?folder=${folder}`,
        ...(await multipart({ 'a.stl': 'a' })),
      });
      expect(res.statusCode).toBe(400);
    }
  });
});
