import { expect, it } from 'vitest';
import { baseName, isAtOrInside, parentOf } from './paths';

it('splits library paths', () => {
  expect([parentOf('a/b/c.stl'), parentOf('c.stl')]).toEqual(['a/b', '']);
  expect([baseName('a/b/c.stl'), baseName('c.stl')]).toEqual(['c.stl', 'c.stl']);
  expect([isAtOrInside('a/b', 'a'), isAtOrInside('a', 'a'), isAtOrInside('ab', 'a')]).toEqual([true, true, false]);
});
