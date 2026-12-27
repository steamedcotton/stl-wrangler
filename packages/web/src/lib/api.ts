import type { LibraryFile } from '@stl-wrangler/shared';

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export const api = {
  listFiles: () => getJson<LibraryFile[]>('/api/files'),
  fileContentUrl: (id: number) => `/api/files/${id}/content`,
};
