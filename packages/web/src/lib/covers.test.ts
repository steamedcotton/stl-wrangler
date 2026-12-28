import { describe, expect, it } from 'vitest';
import { folderCoverCandidates, sameChoice } from './covers';

const image = (path: string) => ({ name: path.split('/').pop()!, path, url: `/api/images?path=${path}` });

describe('folderCoverCandidates', () => {
  it('starts with the default and labels images by their place in the folder', () => {
    const candidates = folderCoverCandidates('terrain', [image('terrain/hill.png'), image('terrain/walls/wall.jpg')]);
    expect(candidates.map((c) => [c.label, c.choice])).toEqual([
      ['Default', null],
      ['hill.png', 'terrain/hill.png'],
      ['walls/wall.jpg', 'terrain/walls/wall.jpg'],
    ]);
  });
});

describe('sameChoice', () => {
  it('compares Item and folder choices by value', () => {
    expect(sameChoice({ kind: 'image', path: 'a.png' }, { kind: 'image', path: 'a.png' })).toBe(true);
    expect(sameChoice('terrain/hill.png', 'terrain/hill.png')).toBe(true);
    expect(sameChoice(null, 'terrain/hill.png')).toBe(false);
  });
});
