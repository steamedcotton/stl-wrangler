import { describe, expect, it } from 'vitest';
import { FOV, VIEW_DIRECTION, fitDistance, squareSnapshotFov } from './camera';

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

describe('squareSnapshotFov', () => {
  it('keeps the field of view of a tall or square view', () => {
    expect(squareSnapshotFov(45, 1)).toBe(45);
    expect(squareSnapshotFov(45, 0.5)).toBe(45);
  });

  it('widens it for a wide view so the square keeps the full width', () => {
    const fov = squareSnapshotFov(45, 2);
    const horizontal = (deg: number, aspect: number) => Math.atan(Math.tan((deg * Math.PI) / 360) * aspect);
    expect(horizontal(fov, 1)).toBeCloseTo(horizontal(45, 2));
    expect(fov).toBeGreaterThan(45);
  });
});
