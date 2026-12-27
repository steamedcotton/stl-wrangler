import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isStl, toAbsolute, toRelative } from './paths.js';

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
});
