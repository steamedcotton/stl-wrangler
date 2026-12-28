import type { FolderListing, ItemSummary, ModelDetail, PrintPhoto, StlDetail } from '@stl-wrangler/shared';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb, type Db } from '../db/client.js';
import { folderCovers } from '../db/schema.js';
import { markModel, unmarkModel } from '../library/models.js';
import { fileSeen } from '../library/sync.js';
import { fileByPath, itemOf, modelByPath, put } from '../library/test-utils.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of png')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('rest of jpeg')]);
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.from('preview')]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.from('rest')]);

let root: string;
let dataDir: string;
let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  dataDir = path.join(root, '.stl-wrangler');
  await mkdir(dataDir);
  db = openDb(':memory:');
  app = await buildApp({ db, libraryRoot: root, dataDir });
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

async function upload(itemId: number, photo: Buffer, preview?: Buffer, name = 'painted.jpg') {
  const form = new FormData();
  if (preview) form.append('preview', new Blob([new Uint8Array(preview)]), 'preview.webp');
  form.append('photo', new Blob([new Uint8Array(photo)]), name);
  const request = new Request('http://localhost/', { method: 'POST', body: form });
  return app.inject({
    method: 'POST',
    url: `/api/items/${itemId}/photos`,
    payload: Buffer.from(await request.arrayBuffer()),
    headers: { 'content-type': request.headers.get('content-type')! },
  });
}

async function photo(itemId: number, bytes = JPEG, preview?: Buffer): Promise<PrintPhoto> {
  const res = await upload(itemId, bytes, preview);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<PrintPhoto>();
}

const setCover = (itemId: number, cover: unknown) =>
  app.inject({ method: 'PUT', url: `/api/items/${itemId}/cover`, payload: { cover } });

const model = async (id: number) => (await app.inject(`/api/models/${id}`)).json<ModelDetail>();
const stl = async (id: number) => (await app.inject(`/api/stls/${id}`)).json<StlDetail>();
const photoFiles = () =>
  existsSync(path.join(dataDir, 'photos')) ? readdirSync(path.join(dataDir, 'photos')).sort() : [];

describe('Print Photos', () => {
  it('stores a photo with its preview and lists it on the Item', async () => {
    await library({ 'orc.stl': 'orc' });
    const item = itemOf(db, { fileId: fileByPath(db, 'orc.stl').id })!;

    const p = await photo(item.id, JPEG, WEBP);

    expect(p).toMatchObject({
      url: `/api/photos/${p.id}`,
      previewUrl: `/api/photos/${p.id}?size=preview`,
      originalName: 'painted.jpg',
    });
    expect(photoFiles()).toEqual([expect.stringMatching(/\.jpg$/), expect.stringMatching(/\.preview\.webp$/)].sort());
    expect((await stl(fileByPath(db, 'orc.stl').id)).photos).toEqual([p]);

    const full = await app.inject(p.url);
    expect([full.statusCode, full.headers['content-type'], full.rawPayload.equals(JPEG)]).toEqual([
      200,
      'image/jpeg',
      true,
    ]);
    const small = await app.inject(p.previewUrl);
    expect([small.headers['content-type'], small.rawPayload.equals(WEBP)]).toEqual(['image/webp', true]);
  });

  it('serves the photo itself when the browser sent no preview', async () => {
    await library({ 'orc.stl': 'orc' });
    const p = await photo(itemOf(db, { fileId: fileByPath(db, 'orc.stl').id })!.id, PNG);
    expect(p.previewUrl).toBe(p.url);
    expect((await app.inject(`${p.url}?size=preview`)).headers['content-type']).toBe('image/png');
  });

  it('refuses files that are not photos, and HEIC with a hint, leaving nothing behind', async () => {
    await library({ 'orc.stl': 'orc' });
    const itemId = itemOf(db, { fileId: fileByPath(db, 'orc.stl').id })!.id;

    const text = await upload(itemId, Buffer.from('not an image'));
    expect([text.statusCode, text.json<{ error: string }>().error]).toEqual([
      400,
      expect.stringMatching(/isn’t a photo/),
    ]);
    const heic = await upload(itemId, HEIC);
    expect(heic.json<{ error: string }>().error).toMatch(/Export the photo as JPEG/);
    expect((await upload(9999, JPEG)).statusCode).toBe(400);
    expect(photoFiles()).toEqual([]);
  });

  it('deletes a photo and its files; a Cover showing it falls back to the default', async () => {
    await library({ 'orc.stl': 'orc' });
    const itemId = itemOf(db, { fileId: fileByPath(db, 'orc.stl').id })!.id;
    const p = await photo(itemId, JPEG, WEBP);
    expect((await setCover(itemId, { kind: 'photo', photoId: p.id })).statusCode).toBe(204);

    expect((await app.inject({ method: 'DELETE', url: `/api/photos/${p.id}` })).statusCode).toBe(204);

    expect(photoFiles()).toEqual([]);
    expect((await app.inject(p.url)).statusCode).toBe(404);
    expect((await stl(fileByPath(db, 'orc.stl').id)).cover).toBeNull();
  });

  it('clears photo files no record points to when the app starts', async () => {
    await library({ 'orc.stl': 'orc' });
    const p = await photo(itemOf(db, { fileId: fileByPath(db, 'orc.stl').id })!.id, JPEG, WEBP);
    await writeFile(path.join(dataDir, 'photos', 'leftover.jpg.tmp'), 'x');
    await writeFile(path.join(dataDir, 'photos', 'deleted-item.jpg'), 'x');

    await buildApp({ db, libraryRoot: root, dataDir });

    expect(photoFiles()).toHaveLength(2);
    expect((await app.inject(p.url)).statusCode).toBe(200);
  });
});

describe('Covers', () => {
  async function dragon() {
    await library({
      'dragon/body.stl': 'big body',
      'dragon/wing.stl': 'w',
      'dragon/render.png': 'png',
      'dragon/img/paint.jpg': 'jpg',
    });
    const m = markModel(db, root, 'dragon');
    return { m, itemId: itemOf(db, { modelId: m.id })!.id };
  }
  const coverUrl = async (modelId: number) => (await model(modelId)).item.coverUrl;

  it('uses a chosen Part, folder image or Print Photo, and goes back to the default', async () => {
    const { m, itemId } = await dragon();
    expect(await coverUrl(m.id)).toBe('/api/images?path=dragon%2Frender.png');

    expect((await setCover(itemId, { kind: 'image', path: 'dragon/img/paint.jpg' })).statusCode).toBe(204);
    expect(await coverUrl(m.id)).toBe('/api/images?path=dragon%2Fimg%2Fpaint.jpg');
    expect((await model(m.id)).cover).toEqual({ kind: 'image', path: 'dragon/img/paint.jpg' });

    const wing = fileByPath(db, 'dragon/wing.stl');
    await setCover(itemId, { kind: 'part', fileId: wing.id });
    // No Thumbnail rendered yet: the default shows meanwhile.
    expect(await coverUrl(m.id)).toBe('/api/images?path=dragon%2Frender.png');
    await mkdir(path.join(dataDir, 'thumbnails'), { recursive: true });
    await writeFile(path.join(dataDir, 'thumbnails', `${wing.hash}.png`), PNG);
    expect(await coverUrl(m.id)).toMatch(new RegExp(`^/api/thumbnails/${wing.hash}\\?v=\\d+$`));

    const p = await photo(itemId, JPEG, WEBP);
    await setCover(itemId, { kind: 'photo', photoId: p.id });
    expect(await coverUrl(m.id)).toBe(p.previewUrl);
    // The folder listing's card shows it too.
    const listing = (await app.inject('/api/folders?path=')).json<{ items: ItemSummary[] }>();
    expect(listing.items.find((i) => i.id === itemId)?.coverUrl).toBe(p.previewUrl);

    await setCover(itemId, null);
    expect([(await model(m.id)).cover, await coverUrl(m.id)]).toEqual([null, '/api/images?path=dragon%2Frender.png']);
  });

  it('keeps a folder-image Cover when the Model moves', async () => {
    const { m, itemId } = await dragon();
    await setCover(itemId, { kind: 'image', path: 'dragon/img/paint.jpg' });

    const res = await app.inject({
      method: 'POST',
      url: '/api/rename',
      payload: { path: 'dragon', name: 'Red Dragon' },
    });
    expect(res.statusCode, res.body).toBe(200);

    expect((await model(m.id)).cover).toEqual({ kind: 'image', path: 'Red Dragon/img/paint.jpg' });
  });

  it('ignores a Cover that no longer applies, without forgetting it', async () => {
    const { m, itemId } = await dragon();
    await setCover(itemId, { kind: 'image', path: 'dragon/img/paint.jpg' });
    await rm(path.join(root, 'dragon/img/paint.jpg'));

    expect([(await model(m.id)).cover, await coverUrl(m.id)]).toEqual([null, '/api/images?path=dragon%2Frender.png']);
    await put(root, 'dragon/img/paint.jpg', 'back');
    expect((await model(m.id)).cover).toEqual({ kind: 'image', path: 'dragon/img/paint.jpg' });
  });

  it('refuses Covers that are not this Item’s', async () => {
    const { itemId } = await dragon();
    await library({ 'orc.stl': 'orc', 'elsewhere.png': 'png' });
    const orcItem = itemOf(db, { fileId: fileByPath(db, 'orc.stl').id })!.id;
    const orcPhoto = await photo(orcItem);

    const refused = [
      { kind: 'photo', photoId: orcPhoto.id },
      { kind: 'part', fileId: fileByPath(db, 'orc.stl').id },
      { kind: 'image', path: 'elsewhere.png' },
      { kind: 'image', path: 'dragon/../elsewhere.png' },
      { kind: 'image', path: 'dragon/body.stl' },
      { kind: 'image', path: 'dragon/missing.png' },
    ];
    for (const cover of refused) expect((await setCover(itemId, cover)).statusCode, JSON.stringify(cover)).toBe(400);
    // A Standalone STL can't use a Part, or an image outside its own folder.
    expect((await setCover(orcItem, { kind: 'part', fileId: fileByPath(db, 'dragon/body.stl').id })).statusCode).toBe(
      400,
    );
    expect((await setCover(orcItem, { kind: 'image', path: 'dragon/render.png' })).statusCode).toBe(400);
    expect((await setCover(orcItem, { kind: 'photo', photoId: orcPhoto.id })).statusCode).toBe(204);
    expect((await stl(fileByPath(db, 'orc.stl').id)).item.coverUrl).toBe(orcPhoto.previewUrl);
  });

  it('gives a photo Cover to the largest STL on unmark, along with the photos', async () => {
    const { m, itemId } = await dragon();
    const p = await photo(itemId);
    await setCover(itemId, { kind: 'photo', photoId: p.id });

    unmarkModel(db, m.id);

    const body = await stl(fileByPath(db, 'dragon/body.stl').id);
    expect([body.photos.map((x) => x.id), body.cover]).toEqual([[p.id], { kind: 'photo', photoId: p.id }]);
    expect((await stl(fileByPath(db, 'dragon/wing.stl').id)).cover).toBeNull();
  });

  it('brings an STL’s photo Cover into a Model that has none when the STL becomes a Part', async () => {
    await library({ 'dragon/body.stl': 'body' });
    const bodyItem = itemOf(db, { fileId: fileByPath(db, 'dragon/body.stl').id })!.id;
    const p = await photo(bodyItem);
    await setCover(bodyItem, { kind: 'photo', photoId: p.id });

    const m = markModel(db, root, 'dragon');

    expect((await model(m.id)).cover).toEqual({ kind: 'photo', photoId: p.id });
    expect(modelByPath(db, 'dragon').id).toBe(m.id);
  });
});

const img = (p: string) => `/api/images?path=${encodeURIComponent(p)}`;

describe('Standalone STL Covers from folder images', () => {
  it('uses an image with the same name by default, else the Thumbnail', async () => {
    await library({ 'minis/Orc.stl': 'orc', 'minis/orc.JPG': 'jpg', 'minis/elf.stl': 'elf', 'minis/scene.png': 'png' });
    const orc = await stl(fileByPath(db, 'minis/Orc.stl').id);
    const elf = await stl(fileByPath(db, 'minis/elf.stl').id);
    expect(orc.item.coverUrl).toBe(img('minis/orc.JPG'));
    expect(elf.item.coverUrl).toBeNull(); // no Thumbnail rendered yet
    expect(orc.cover).toBeNull();
    expect(orc.images.map((i) => i.path)).toEqual(['minis/orc.JPG', 'minis/scene.png']);
  });

  it('uses a chosen image in its own folder, and ignores it once the STL moves away', async () => {
    await library({ 'minis/elf.stl': 'elf', 'minis/scene.png': 'png', 'minis/sub/deep.png': 'png' });
    const fileId = fileByPath(db, 'minis/elf.stl').id;
    const itemId = itemOf(db, { fileId })!.id;

    // Only images directly beside it: not in a subfolder.
    expect((await setCover(itemId, { kind: 'image', path: 'minis/sub/deep.png' })).statusCode).toBe(400);
    expect((await setCover(itemId, { kind: 'image', path: 'minis/scene.png' })).statusCode).toBe(204);
    const detail = await stl(fileId);
    expect([detail.item.coverUrl, detail.cover]).toEqual([
      img('minis/scene.png'),
      { kind: 'image', path: 'minis/scene.png' },
    ]);

    const moved = await app.inject({ method: 'POST', url: '/api/move', payload: { paths: ['minis/elf.stl'], to: '' } });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((await stl(fileId)).cover).toBeNull();
  });
});

describe('Folder Covers', () => {
  const folders = async (p = '') =>
    (await app.inject(`/api/folders?path=${encodeURIComponent(p)}`)).json<FolderListing>();
  const cardOf = async (p: string) =>
    (await folders(path.posix.dirname(p) === '.' ? '' : path.posix.dirname(p))).folders.find((f) => f.path === p);
  const setFolderCover = (p: string, image: string | null) =>
    app.inject({ method: 'PUT', url: '/api/folders/cover', payload: { path: p, image } });

  beforeEach(() =>
    library({
      'terrain/b-ruins.png': 'png',
      'terrain/a-hill.webp': 'webp',
      'terrain/walls/wall.stl': 'wall',
      'terrain/walls/wall.jpg': 'jpg',
      'terrain/walls/deep/far.png': 'png',
      'terrain/._hidden.png': 'png',
    }),
  );

  it('shows the first image in the folder, or one level down, and lists the folder’s images', async () => {
    expect((await cardOf('terrain'))!.coverUrl).toBe(img('terrain/a-hill.webp'));
    const listing = await folders('terrain');
    expect(listing.images.map((i) => i.path)).toEqual(['terrain/a-hill.webp', 'terrain/b-ruins.png']);
    expect(listing.coverImages.map((i) => i.path)).toEqual([
      'terrain/a-hill.webp',
      'terrain/b-ruins.png',
      'terrain/walls/wall.jpg',
    ]);
    expect((await folders('')).folders.find((f) => f.path === 'terrain')).toBeDefined();
  });

  it('uses a chosen image, refuses others, and goes back to the default', async () => {
    expect((await setFolderCover('terrain', 'terrain/walls/wall.jpg')).statusCode).toBe(204);
    expect((await cardOf('terrain'))!.coverUrl).toBe(img('terrain/walls/wall.jpg'));
    expect((await folders('terrain')).cover).toBe('terrain/walls/wall.jpg');

    for (const [folder, image] of [
      ['terrain', 'terrain/walls/deep/far.png'], // two levels down
      ['terrain', 'terrain/._hidden.png'],
      ['terrain', 'terrain/walls/wall.stl'],
      ['terrain', 'terrain/missing.png'],
      ['terrain', 'elsewhere.png'],
      ['', 'terrain/a-hill.webp'], // the library root has no card
      ['nowhere', 'nowhere/x.png'],
    ]) {
      expect((await setFolderCover(folder!, image!)).statusCode, `${folder} ${image}`).toBe(400);
    }

    expect((await setFolderCover('terrain', null)).statusCode).toBe(204);
    expect((await cardOf('terrain'))!.coverUrl).toBe(img('terrain/a-hill.webp'));
  });

  it('refuses Models and folders inside them', async () => {
    markModel(db, root, 'terrain/walls');
    expect((await setFolderCover('terrain/walls', 'terrain/walls/wall.jpg')).statusCode).toBe(400);
    expect((await setFolderCover('terrain/walls/deep', 'terrain/walls/deep/far.png')).statusCode).toBe(400);
  });

  it('follows the folder when it is renamed in the app', async () => {
    await setFolderCover('terrain', 'terrain/b-ruins.png');
    const res = await app.inject({ method: 'POST', url: '/api/rename', payload: { path: 'terrain', name: 'scenery' } });
    expect(res.statusCode, res.body).toBe(200);
    expect((await cardOf('scenery'))!.coverUrl).toBe(img('scenery/b-ruins.png'));
  });

  it('follows a chosen image when its subfolder is renamed, and lets go when it moves out of reach', async () => {
    await setFolderCover('terrain', 'terrain/walls/wall.jpg');
    const rename = await app.inject({
      method: 'POST',
      url: '/api/rename',
      payload: { path: 'terrain/walls', name: 'ramparts' },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    expect((await cardOf('terrain'))!.coverUrl).toBe(img('terrain/ramparts/wall.jpg'));

    const move = await app.inject({
      method: 'POST',
      url: '/api/move',
      payload: { paths: ['terrain/ramparts'], to: '' },
    });
    expect(move.statusCode, move.body).toBe(200);
    expect((await cardOf('terrain'))!.coverUrl).toBe(img('terrain/a-hill.webp'));
  });

  it('follows a Model’s chosen image when a subfolder inside the Model is renamed', async () => {
    const m = markModel(db, root, 'terrain');
    const itemId = itemOf(db, { modelId: m.id })!.id;
    expect((await setCover(itemId, { kind: 'image', path: 'terrain/walls/deep/far.png' })).statusCode).toBe(204);
    const rename = await app.inject({
      method: 'POST',
      url: '/api/rename',
      payload: { path: 'terrain/walls/deep', name: 'far away' },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    expect((await model(m.id)).cover).toEqual({ kind: 'image', path: 'terrain/walls/far away/far.png' });
  });

  it('passes the choice to the Model on mark, and back on unmark', async () => {
    await setFolderCover('terrain', 'terrain/b-ruins.png');
    const m = markModel(db, root, 'terrain');
    expect((await model(m.id)).cover).toEqual({ kind: 'image', path: 'terrain/b-ruins.png' });
    unmarkModel(db, m.id);
    expect((await cardOf('terrain'))!.coverUrl).toBe(img('terrain/b-ruins.png'));
  });

  it('forgets choices inside a Model sent to the Trash', async () => {
    // Chosen before `terrain` became a Model; kept while it is one, for an unmark.
    await setFolderCover('terrain/walls', 'terrain/walls/wall.jpg');
    const m = markModel(db, root, 'terrain');
    expect(db.select().from(folderCovers).all()).toHaveLength(1);
    const res = await app.inject({ method: 'POST', url: '/api/trash', payload: { paths: [m.path] } });
    expect(res.statusCode, res.body).toBe(200);
    expect(db.select().from(folderCovers).all()).toEqual([]);
  });
});
