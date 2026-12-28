import type { FolderListing, ModelDetail, StlDetail, ThumbnailJob } from '@stl-wrangler/shared';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { LibraryEvents } from '../library/events.js';
import { markModel } from '../library/models.js';
import { fileSeen } from '../library/sync.js';
import { addTag, fileByPath, put } from '../library/test-utils.js';

// A minimal valid PNG header; the server only checks the signature.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

let root: string;
let dataDir: string;
let db: Db;
let events: LibraryEvents;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  dataDir = path.join(root, '.stl-wrangler');
  await mkdir(dataDir);
  db = openDb(':memory:');
  events = new LibraryEvents();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function library(contents: Record<string, string>) {
  for (const [rel, body] of Object.entries(contents)) {
    await put(root, rel, body);
    if (rel.toLowerCase().endsWith('.stl')) await fileSeen(db, root, rel);
  }
}

const app = () => buildApp({ db, libraryRoot: root, dataDir, events });

async function getJson<T>(url: string, status = 200): Promise<T> {
  const res = await (await app()).inject({ method: 'GET', url });
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
}

describe('GET /api/folders', () => {
  it('lists plain folders, Models and Standalone STLs directly in the folder', async () => {
    await library({
      'cube.stl': 'cube',
      'minis/orc.stl': 'orc',
      'minis/elves/elf.stl': 'elf',
      'dragon/body.stl': 'body',
      'dragon/arms/left.stl': 'left',
      '.hidden/secret.stl': 'secret',
    });
    const model = markModel(db, root, 'dragon');
    addTag(db, { modelId: model.id }, 'miniature');

    const listing = await getJson<FolderListing>('/api/folders');

    expect(listing.modelId).toBeNull();
    expect(listing.folders).toEqual([{ name: 'minis', path: 'minis', stlCount: 2, coverUrl: null }]);
    expect(listing.items.map((i) => [i.kind, i.name, i.partCount])).toEqual([
      ['stl', 'cube.stl', 1],
      ['model', 'dragon', 2],
    ]);
    expect(listing.items[1]).toMatchObject({ modelId: model.id, tags: ['miniature'], size: 8 });
  });

  it('lists a subfolder', async () => {
    await library({ 'minis/orc.stl': 'orc', 'minis/elves/elf.stl': 'elf' });

    const listing = await getJson<FolderListing>('/api/folders?path=minis');

    expect(listing.folders.map((f) => f.path)).toEqual(['minis/elves']);
    expect(listing.items.map((i) => i.path)).toEqual(['minis/orc.stl']);
  });

  it('points at the Model instead of listing a Model’s folder', async () => {
    await library({ 'dragon/arms/left.stl': 'left' });
    const model = markModel(db, root, 'dragon');

    expect(await getJson<FolderListing>('/api/folders?path=dragon/arms')).toMatchObject({
      modelId: model.id,
      items: [],
    });
  });

  it('refuses things that are not library folders', async () => {
    await library({ 'cube.stl': 'cube' });

    await getJson('/api/folders?path=nope', 404);
    await getJson('/api/folders?path=cube.stl', 404);
    await getJson('/api/folders?path=.stl-wrangler', 404);
    await getJson('/api/folders?path=../..', 400);
  });
});

describe('Covers', () => {
  it('uses the first image in a Model’s folder', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/images/b.png': 'x', 'dragon/z-render.jpg': 'x' });
    markModel(db, root, 'dragon');

    const [item] = (await getJson<FolderListing>('/api/folders')).items;
    expect(item?.coverUrl).toBe(`/api/images?path=${encodeURIComponent('dragon/z-render.jpg')}`);
  });

  it('falls back to the largest Part’s Thumbnail once it is rendered', async () => {
    await library({ 'dragon/big.stl': 'a big body', 'dragon/small.stl': 'tail' });
    markModel(db, root, 'dragon');
    const big = fileByPath(db, 'dragon/big.stl');

    expect((await getJson<FolderListing>('/api/folders')).items[0]?.coverUrl).toBeNull();
    await (
      await app()
    ).inject({
      method: 'PUT',
      url: `/api/thumbnails/${big.hash}`,
      headers: { 'content-type': 'image/png' },
      body: PNG,
    });
    expect((await getJson<FolderListing>('/api/folders')).items[0]?.coverUrl).toMatch(
      new RegExp(`^/api/thumbnails/${big.hash}\\?v=\\d+$`),
    );
  });
});

describe('Model and STL details', () => {
  it('lists a Model’s Parts and folder images', async () => {
    await library({ 'dragon/body.stl': 'body', 'dragon/arms/left.stl': 'left', 'dragon/render.png': 'x' });
    const model = markModel(db, root, 'dragon');

    const detail = await getJson<ModelDetail>(`/api/models/${model.id}`);

    expect(detail.item).toMatchObject({ kind: 'model', name: 'dragon' });
    expect(detail.parts.map((p) => p.partPath)).toEqual(['arms/left.stl', 'body.stl']);
    expect(detail.images.map((i) => i.path)).toEqual(['dragon/render.png']);
  });

  it('shows a Standalone STL but not a Part', async () => {
    await library({ 'cube.stl': 'cube', 'dragon/body.stl': 'body' });
    markModel(db, root, 'dragon');

    const detail = await getJson<StlDetail>(`/api/stls/${fileByPath(db, 'cube.stl').id}`);
    expect(detail.item).toMatchObject({ kind: 'stl', name: 'cube.stl' });
    await getJson(`/api/stls/${fileByPath(db, 'dragon/body.stl').id}`, 404);
  });
});

describe('GET /api/images', () => {
  it('serves images in the library and nothing else', async () => {
    await library({ 'dragon/render.png': 'pixels', 'cube.stl': 'cube' });
    await writeFile(path.join(dataDir, 'secret.png'), 'x');
    const a = await app();

    const ok = await a.inject({ method: 'GET', url: '/api/images?path=dragon/render.png' });
    expect([ok.statusCode, ok.headers['content-type'], ok.body]).toEqual([200, 'image/png', 'pixels']);
    expect((await a.inject({ method: 'GET', url: '/api/images?path=cube.stl' })).statusCode).toBe(404);
    expect((await a.inject({ method: 'GET', url: '/api/images?path=.stl-wrangler/secret.png' })).statusCode).toBe(404);
  });
});

describe('Thumbnails', () => {
  it('lists one job per hash, preferring the folder being looked at', async () => {
    await library({ 'a.stl': 'same', 'b/copy.stl': 'same', 'minis/orc.stl': 'orc' });

    const jobs = await getJson<ThumbnailJob[]>('/api/thumbnails/missing?prefer=minis');

    expect(jobs.map((j) => j.hash)).toEqual([fileByPath(db, 'minis/orc.stl').hash, fileByPath(db, 'a.stl').hash]);
  });

  it('stores an uploaded Thumbnail, serves it and tells open tabs', async () => {
    await library({ 'cube.stl': 'cube' });
    const { hash } = fileByPath(db, 'cube.stl');
    const seen: unknown[] = [];
    events.on((e) => seen.push(e));
    const a = await app();

    const put = await a.inject({
      method: 'PUT',
      url: `/api/thumbnails/${hash}`,
      headers: { 'content-type': 'image/png' },
      body: PNG,
    });
    expect(put.statusCode).toBe(204);
    expect(seen).toEqual([{ type: 'thumbnail', hash }]);

    const got = await a.inject({ method: 'GET', url: `/api/thumbnails/${hash}` });
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(PNG)).toBe(true);
    expect(await getJson<ThumbnailJob[]>('/api/thumbnails/missing')).toEqual([]);
  });

  it('gives a replaced Thumbnail a new URL, and drops it on DELETE so it is rendered again', async () => {
    await library({ 'cube.stl': 'cube' });
    const { hash } = fileByPath(db, 'cube.stl');
    const a = await app();
    const put = () =>
      a.inject({ method: 'PUT', url: `/api/thumbnails/${hash}`, headers: { 'content-type': 'image/png' }, body: PNG });
    const url = async () => (await getJson<FolderListing>('/api/folders')).items[0]?.coverUrl;

    await put();
    const first = await url();
    // Make the modification time move on even on coarse-grained filesystems.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await put();
    expect(await url()).not.toBe(first);

    expect((await a.inject({ method: 'DELETE', url: `/api/thumbnails/${hash}` })).statusCode).toBe(204);
    expect(await url()).toBeNull();
    expect((await getJson<ThumbnailJob[]>('/api/thumbnails/missing')).map((j) => j.hash)).toEqual([hash]);
    expect((await a.inject({ method: 'DELETE', url: '/api/thumbnails/..%2F..%2Fetc' })).statusCode).toBe(404);
  });

  it('refuses uploads that are not PNGs or are for unknown hashes', async () => {
    await library({ 'cube.stl': 'cube' });
    const { hash } = fileByPath(db, 'cube.stl');
    const a = await app();
    const upload = (h: string, body: Buffer) =>
      a.inject({ method: 'PUT', url: `/api/thumbnails/${h}`, headers: { 'content-type': 'image/png' }, body });

    expect((await upload(hash!, Buffer.from('not a png'))).statusCode).toBe(400);
    expect((await upload('0123456789abcdef', PNG)).statusCode).toBe(404);
    expect((await upload('../../etc', PNG)).statusCode).toBe(404);
  });
});

describe('GET /api/events', () => {
  it('streams events, gathering bursts of changes into one', async () => {
    const a = await app();
    const address = await a.listen({ host: '127.0.0.1', port: 0 });
    const controller = new AbortController();
    try {
      const res = await fetch(`${address}/api/events`, { signal: controller.signal });
      expect(res.headers.get('content-type')).toBe('text/event-stream');
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let text = decoder.decode((await reader.read()).value); // ': connected'

      events.emit({ type: 'changed' });
      events.emit({ type: 'changed' });
      events.emit({ type: 'thumbnail', hash: 'abc' });
      while ((text.match(/^data:/gm) ?? []).length < 2) text += decoder.decode((await reader.read()).value);
      await new Promise((r) => setTimeout(r, 300)); // past the coalescing window
      events.emit({ type: 'thumbnail', hash: 'def' });
      while (!text.includes('def')) text += decoder.decode((await reader.read()).value);

      const data = text
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => JSON.parse(l.slice(6)) as unknown);
      expect(data).toEqual([
        { type: 'thumbnail', hash: 'abc' },
        { type: 'changed' },
        { type: 'thumbnail', hash: 'def' },
      ]);
    } finally {
      controller.abort();
      await a.close();
    }
  });
});
