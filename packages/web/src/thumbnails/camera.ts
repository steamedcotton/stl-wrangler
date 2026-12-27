/** Thumbnails are square PNGs of this many pixels per side. */
export const THUMBNAIL_SIZE = 384;
/** Vertical field of view of the thumbnail camera, in degrees. */
export const FOV = 30;
/** Where the camera sits relative to the model: front-right, from above. */
export const VIEW_DIRECTION: readonly [number, number, number] = normalize([1, 0.75, 1.2]);

function normalize([x, y, z]: [number, number, number]): [number, number, number] {
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
}

/**
 * How far from a bounding sphere's centre a perspective camera must be for
 * the whole sphere to fit in view, with `margin` (1.1 = 10%) to spare.
 */
export function fitDistance(radius: number, fovDegrees = FOV, margin = 1.1): number {
  return (radius * margin) / Math.sin((fovDegrees * Math.PI) / 360);
}
