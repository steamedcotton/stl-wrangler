import { describe, expect, it } from 'vitest';
import { folderCoverCandidates, sameChoice, setCoverCandidates } from './covers';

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

describe('setCoverCandidates', () => {
  it('offers images by their place in the Set, then its Models that have a Cover', () => {
    const candidates = setCoverCandidates(
      'tide',
      [],
      [image('tide/renders/all.png')],
      [
        { modelId: 1, name: 'Rider A', setPath: 'Riders/Rider A', coverUrl: '/rider.png' },
        { modelId: 2, name: 'Bare', setPath: 'Bare', coverUrl: null },
      ],
    );
    expect(candidates.map((c) => [c.label, c.choice])).toEqual([
      ['Default', null],
      ['renders/all.png', { kind: 'image', path: 'tide/renders/all.png' }],
      ['Model: Riders/Rider A', { kind: 'model', modelId: 1 }],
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
