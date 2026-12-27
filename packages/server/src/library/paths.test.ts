import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isHidden, isStl, toAbsolute, toRelative } from './paths.js';

const root = path.resolve('/library');

describe('paths', () => {
  it('detects STL files case-insensitively', () => {
    expect(isStl('a/B.STL')).toBe(true);
    expect(isStl('photo.png')).toBe(false);
  });

  it('round-trips library-relative paths with forward slashes', () => {
    const abs = path.join(root, 'minis', 'orc.stl');
    expect(toRelative(root, abs)).toBe('minis/orc.stl');
    expect(toAbsolute(root, 'minis/orc.stl')).toBe(abs);
  });

  it('refuses paths that escape the library', () => {
    expect(() => toAbsolute(root, '../etc/passwd')).toThrow(/escapes/);
    expect(() => toAbsolute(root, '/etc/passwd')).toThrow(/escapes/);
  });

  it('does not count hidden files as STLs, such as macOS ._ metadata files', () => {
    expect(isStl('minis/._orc.stl')).toBe(false);
    expect(isStl('._orc.stl')).toBe(false);
    expect(isStl('minis/orc.stl')).toBe(true);
    expect(isStl('/Volumes/.drive/minis/orc.stl')).toBe(true);
  });

  it('finds hidden segments anywhere in a library path', () => {
    expect(isHidden('minis/._orc.stl')).toBe(true);
    expect(isHidden('.Trashes/501/orc.stl')).toBe(true);
    expect(isHidden('.stl-wrangler/library.db')).toBe(true);
    expect(isHidden('minis/orc.stl')).toBe(false);
    expect(isHidden('minis/orc..stl')).toBe(false);
    expect(isHidden('')).toBe(false);
  });
});
