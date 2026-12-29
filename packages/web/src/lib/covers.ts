import type { CoverChoice, FolderImage, Part, PrintPhoto, SetModel } from '@stl-wrangler/shared';

/** One choice in the cover picker. `choice` is what gets saved; null is the default. */
export interface Candidate<T = CoverChoice> {
  key: string;
  label: string;
  url: string | null;
  choice: T | null;
}

export const sameChoice = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Every possible Cover for an Item: its Print Photos, images in its folder,
 * and for a Model its Parts.
 */
export function coverCandidates(photos: PrintPhoto[], images: FolderImage[], parts: Part[]): Candidate[] {
  return [
    { key: 'default', label: 'Default', url: null, choice: null },
    ...photos.map((p) => ({
      key: `photo:${p.id}`,
      label: p.originalName ?? 'Print Photo',
      url: p.previewUrl,
      choice: { kind: 'photo' as const, photoId: p.id },
    })),
    ...images.map((i) => ({
      key: `image:${i.path}`,
      label: i.name,
      url: i.url,
      choice: { kind: 'image' as const, path: i.path },
    })),
    ...parts
      .filter((p) => p.thumbnailUrl !== null)
      .map((p) => ({
        key: `part:${p.id}`,
        label: p.partPath,
        url: p.thumbnailUrl,
        choice: { kind: 'part' as const, fileId: p.id },
      })),
  ];
}

/** Every possible Cover for a Model Set: its Print Photos, images anywhere in it, and its Models' Covers. */
export function setCoverCandidates(
  setPath: string,
  photos: PrintPhoto[],
  images: FolderImage[],
  models: SetModel[],
): Candidate[] {
  return [
    ...coverCandidates(photos, images, []).map((c) =>
      c.choice?.kind === 'image' ? { ...c, label: c.choice.path.slice(setPath.length + 1) } : c,
    ),
    ...models
      .filter((m) => m.coverUrl !== null)
      .map((m) => ({
        key: `model:${m.modelId}`,
        label: `Model: ${m.setPath}`,
        url: m.coverUrl,
        choice: { kind: 'model' as const, modelId: m.modelId },
      })),
  ];
}

/** Every possible Cover for a plain folder's card: images in it or one level down. */
export function folderCoverCandidates(folder: string, images: FolderImage[]): Candidate<string>[] {
  return [
    { key: 'default', label: 'Default', url: null, choice: null },
    ...images.map((i) => ({
      key: i.path,
      // Images one level down are labelled with their subfolder.
      label: i.path.slice(folder.length + 1),
      url: i.url,
      choice: i.path,
    })),
  ];
}
