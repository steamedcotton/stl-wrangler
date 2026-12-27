import { describe, expect, it } from 'vitest';
import { FOV, VIEW_DIRECTION, fitDistance } from './camera';

describe('fitDistance', () => {
  it('keeps the whole bounding sphere inside the view cone', () => {
    for (const radius of [0.5, 10, 2500]) {
      const d = fitDistance(radius);
      // Angle from the view axis to the sphere's edge must be within half the FOV.
      const halfAngle = Math.asin(radius / d);
      expect(halfAngle).toBeLessThan((FOV * Math.PI) / 360);
    }
  });

  it('scales with the model', () => {
    expect(fitDistance(20)).toBeCloseTo(fitDistance(10) * 2);
  });
});

it('uses a unit view direction', () => {
  expect(Math.hypot(...VIEW_DIRECTION)).toBeCloseTo(1);
});
