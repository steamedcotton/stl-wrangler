import type {
  CreateFolderResult,
  FolderListing,
  ModelDetail,
  OperationResult,
  SearchResponse,
  StlDetail,
  TagCount,
  TagItemsResult,
  ThumbnailJob,
} from '@stl-wrangler/shared';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

/** POSTs JSON. A rejected request throws with the server's explanation. */
async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(data?.error ?? data?.message ?? `${url}: ${res.status} ${res.statusText}`);
  return data as T;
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
  createFolder: (parent: string, name: string) => postJson<CreateFolderResult>('/api/folders', { parent, name }),
  move: (paths: string[], to: string, preview: boolean) =>
    postJson<OperationResult>('/api/move', { paths, to, preview }),
  rename: (path: string, name: string, preview: boolean) =>
    postJson<OperationResult>('/api/rename', { path, name, preview }),
  markModels: (folders: string[], preview: boolean) => postJson<OperationResult>('/api/models', { folders, preview }),
  unmarkModel: (id: number, preview: boolean) => postJson<OperationResult>(`/api/models/${id}/unmark`, { preview }),
  tags: () => getJson<TagCount[]>('/api/tags'),
  tagItems: (items: number[], add: string[], remove: string[]) =>
    postJson<TagItemsResult>('/api/items/tags', { items, add, remove }),
  async uploadThumbnail(hash: string, png: Blob): Promise<void> {
    const res = await fetch(`/api/thumbnails/${hash}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: png,
    });
    if (!res.ok) throw new Error(`Thumbnail upload failed: ${res.status}`);
  },
};
