import { describe, expect, it } from 'vitest';
import { fitWithin } from './photoPreview';

describe('fitWithin', () => {
  it('scales the longest edge down to the limit, keeping the shape', () => {
    expect(fitWithin(4032, 3024, 800)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(3024, 4032, 800)).toEqual({ width: 600, height: 800 });
  });

  it('never scales up, and never to zero', () => {
    expect(fitWithin(640, 480, 800)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(10000, 1, 800)).toEqual({ width: 800, height: 1 });
  });
});
