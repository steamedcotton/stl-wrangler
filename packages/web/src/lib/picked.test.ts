import { describe, expect, it } from 'vitest';
import { prepareUpload } from './picked';

const f = (path: string) => ({ path, file: {} as File });

describe('prepareUpload', () => {
  it('keeps STLs only', () => {
    const r = prepareUpload([f('a.stl'), f('notes.txt'), f('B.STL')]);
    expect([r.files.map((p) => p.path), r.skipped, r.folderName]).toEqual([['a.stl', 'B.STL'], 1, null]);
  });

  it('recognizes one dropped folder and offers its name', () => {
    const r = prepareUpload([f('Red Dragon/body.stl'), f('Red Dragon/arms/left.stl'), f('Red Dragon/render.jpg')]);
    expect([r.files.map((p) => p.path), r.skipped, r.folderName]).toEqual([['body.stl', 'arms/left.stl'], 1, 'Red Dragon']);
  });

  it('keeps paths as they are when things came from several places', () => {
    const r = prepareUpload([f('dragon/body.stl'), f('orc.stl')]);
    expect([r.files.map((p) => p.path), r.folderName]).toEqual([['dragon/body.stl', 'orc.stl'], null]);
  });
});
