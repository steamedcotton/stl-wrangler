import type { FolderListing, ModelDetail, SearchResponse, StlDetail, ThumbnailJob } from '@stl-wrangler/shared';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export const api = {
  listFolder: (path: string) => getJson<FolderListing>(`/api/folders?path=${encodeURIComponent(path)}`),
  model: (id: number) => getJson<ModelDetail>(`/api/models/${id}`),
  items: (query: string, limit: number) =>
    getJson<SearchResponse>(`/api/items?q=${encodeURIComponent(query)}&limit=${limit}`),
  stl: (id: number) => getJson<StlDetail>(`/api/stls/${id}`),
  fileContentUrl: (id: number) => `/api/files/${id}/content`,
  missingThumbnails: (prefer: string) =>
    getJson<ThumbnailJob[]>(`/api/thumbnails/missing?prefer=${encodeURIComponent(prefer)}`),
  async uploadThumbnail(hash: string, png: Blob): Promise<void> {
    const res = await fetch(`/api/thumbnails/${hash}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: png,
    });
    if (!res.ok) throw new Error(`Thumbnail upload failed: ${res.status}`);
  },
};
