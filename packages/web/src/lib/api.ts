import type {
  CleanupSummary,
  CommitUploadRequest,
  RestoreResult,
  TrashEntry,
  CoverChoice,
  PrintPhoto,
  CommitUploadResult,
  CreateFolderResult,
  FolderListing,
  ModelDetail,
  OperationResult,
  SearchResponse,
  SetDetail,
  SetFolderCoverRequest,
  StagedUpload,
  StlDetail,
  TagCount,
  TagItemsResult,
  ThumbnailJob,
} from '@stl-wrangler/shared';
import type { PickedFile } from './picked';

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

/** Sends a request; a rejected one throws with the server's explanation. */
async function send<T = undefined>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => undefined)) as (T & { error?: string; message?: string }) | undefined;
  if (!res.ok) throw new Error(data?.error ?? data?.message ?? `${url}: ${res.status} ${res.statusText}`);
  return data as T;
}

/**
 * Sends files to be staged. Uses XHR rather than fetch for upload progress.
 * `onProgress` gets 0..1. Abort with `signal`.
 */
function stageUpload(folder: string, files: PickedFile[], onProgress: (fraction: number) => void, signal: AbortSignal) {
  return new Promise<StagedUpload>((resolve, reject) => {
    const form = new FormData();
    form.append('paths', JSON.stringify(files.map((f) => f.path)));
    for (const f of files) form.append('file', f.file, f.file.name);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/uploads?folder=${encodeURIComponent(folder)}`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      const body = xhr.response as (StagedUpload & { error?: string; message?: string }) | null;
      if (xhr.status >= 200 && xhr.status < 300 && body) resolve(body);
      else reject(new Error(body?.error ?? body?.message ?? `Upload failed: ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Upload failed: the connection was lost'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

export const api = {
  listFolder: (path: string) => getJson<FolderListing>(`/api/folders?path=${encodeURIComponent(path)}`),
  model: (id: number) => getJson<ModelDetail>(`/api/models/${id}`),
  items: (query: string, limit: number) =>
    getJson<SearchResponse>(`/api/items?q=${encodeURIComponent(query)}&limit=${limit}`),
  stl: (id: number) => getJson<StlDetail>(`/api/stls/${id}`),
  set: (id: number) => getJson<SetDetail>(`/api/sets/${id}`),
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
  markSet: (folder: string, preview: boolean) => postJson<OperationResult>('/api/sets', { folder, preview }),
  unmarkSet: (id: number, preview: boolean) => postJson<OperationResult>(`/api/sets/${id}/unmark`, { preview }),
  stageUpload,
  commitUpload: (id: string, body: CommitUploadRequest) =>
    postJson<CommitUploadResult>(`/api/uploads/${id}/commit`, body),
  discardUpload: (id: string) => fetch(`/api/uploads/${id}`, { method: 'DELETE' }).then(() => undefined),
  uploadPhoto: (itemId: number, photo: File, preview: Blob | null) => {
    const form = new FormData();
    if (preview) form.append('preview', preview, 'preview');
    form.append('photo', photo, photo.name);
    return send<PrintPhoto>(`/api/items/${itemId}/photos`, { method: 'POST', body: form });
  },
  deletePhoto: (id: number) => send(`/api/photos/${id}`, { method: 'DELETE' }),
  setCover: (itemId: number, cover: CoverChoice | null) =>
    send(`/api/items/${itemId}/cover`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cover }),
    }),
  setFolderCover: (path: string, image: string | null) =>
    send('/api/folders/cover', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, image } satisfies SetFolderCoverRequest),
    }),
  trash: (paths: string[], preview: boolean) => postJson<OperationResult>('/api/trash', { paths, preview }),
  trashList: () => getJson<TrashEntry[]>('/api/trash'),
  restore: (id: number) => postJson<RestoreResult>(`/api/trash/${id}/restore`, {}),
  cleanupSummary: () => getJson<CleanupSummary>('/api/cleanup'),
  cleanUp: () => postJson<CleanupSummary>('/api/cleanup', {}),
  tags: () => getJson<TagCount[]>('/api/tags'),
  tagItems: (items: number[], add: string[], remove: string[]) =>
    postJson<TagItemsResult>('/api/items/tags', { items, add, remove }),
  deleteThumbnail: (hash: string) => send(`/api/thumbnails/${hash}`, { method: 'DELETE' }),
  async uploadThumbnail(hash: string, png: Blob): Promise<void> {
    const res = await fetch(`/api/thumbnails/${hash}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: png,
    });
    if (!res.ok) throw new Error(`Thumbnail upload failed: ${res.status}`);
  },
};
