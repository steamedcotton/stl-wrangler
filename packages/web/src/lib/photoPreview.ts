/** Longest edge of a Print Photo's preview, in pixels. */
export const PREVIEW_EDGE = 800;

/** Size to scale `width`×`height` down to so neither edge exceeds `max`. Never scales up. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * A smaller copy of a photo for grids and Covers, rendered here so the server
 * needn't resize images. Null when the browser can't decode it (the server
 * then serves the photo itself), or when it's already small.
 */
export async function makePreview(file: File): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    // Applies the EXIF orientation, so portrait phone photos stay upright.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, PREVIEW_EDGE);
    if (width === bitmap.width && file.size < 400 * 1024) return null;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}
