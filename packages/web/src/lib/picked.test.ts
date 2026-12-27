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
    expect([r.files.map((p) => p.path), r.skipped, r.folderName]).toEqual([
      ['body.stl', 'arms/left.stl'],
      1,
      'Red Dragon',
    ]);
  });

  it('drops hidden files silently, such as macOS ._ metadata files', () => {
    const r = prepareUpload([
      f('Dragon/body.stl'),
      f('Dragon/._body.stl'),
      f('Dragon/.DS_Store'),
      f('Dragon/.cache/x.stl'),
    ]);
    expect([r.files.map((p) => p.path), r.skipped, r.folderName]).toEqual([['body.stl'], 0, 'Dragon']);
  });

  it('keeps paths as they are when things came from several places', () => {
    const r = prepareUpload([f('dragon/body.stl'), f('orc.stl')]);
    expect([r.files.map((p) => p.path), r.folderName]).toEqual([['dragon/body.stl', 'orc.stl'], null]);
  });
});

describe('isPhoto', () => {
  it('goes by the type, or the extension when there is none', async () => {
    const { isPhoto } = await import('./picked');
    expect(isPhoto({ name: 'a.jpg', type: 'image/jpeg' })).toBe(true);
    expect(isPhoto({ name: 'IMG_1.HEIC', type: '' })).toBe(true);
    expect(isPhoto({ name: 'orc.stl', type: '' })).toBe(false);
    expect(isPhoto({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
  });
});
