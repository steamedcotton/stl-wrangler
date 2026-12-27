import type { LibraryFile } from '@stl-wrangler/shared';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { openDb, type Db } from './db/client.js';
import { fileSeen } from './library/sync.js';

let root: string;
let db: Db;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'stl-wrangler-'));
  db = openDb(':memory:');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('lists files and serves their contents', async () => {
  await writeFile(path.join(root, 'cube.stl'), 'solid cube');
  await fileSeen(db, root, 'cube.stl');
  const app = await buildApp({ db, libraryRoot: root, dataDir: path.join(root, '.stl-wrangler') });

  const list = await app.inject({ method: 'GET', url: '/api/files' });
  const body = list.json<LibraryFile[]>();
  expect(body).toEqual([expect.objectContaining({ path: 'cube.stl', name: 'cube.stl', hasThumbnail: false })]);

  const content = await app.inject({ method: 'GET', url: `/api/files/${body[0]!.id}/content` });
  expect(content.statusCode).toBe(200);
  expect(content.body).toBe('solid cube');
});
