import type { CoverChoice, FolderImage, Part, PrintPhoto } from '@stl-wrangler/shared';

export interface Candidate {
  key: string;
  label: string;
  url: string | null;
  choice: CoverChoice | null;
}

export const sameChoice = (a: CoverChoice | null, b: CoverChoice | null) => JSON.stringify(a) === JSON.stringify(b);

/** Every possible Cover for an Item: its Print Photos, and for a Model its folder images and Parts. */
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
      .filter((p) => p.hasThumbnail && p.hash)
      .map((p) => ({
        key: `part:${p.id}`,
        label: p.partPath,
        url: `/api/thumbnails/${p.hash}`,
        choice: { kind: 'part' as const, fileId: p.id },
      })),
  ];
}
