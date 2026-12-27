import { useEffect } from 'react';
import { api } from '../lib/api';
import { replaceRoute } from '../lib/route';
import { useFetch } from '../lib/useFetch';
import { useThumbnailFocus } from '../thumbnails/focus';
import { Breadcrumbs } from './Breadcrumbs';
import { FolderCard, ItemCard } from './ItemCard';

export function FolderView({ path, version }: { path: string; version: number }) {
  const { data, error } = useFetch(`folder:${path}`, version, () => api.listFolder(path));
  useThumbnailFocus(path);

  // A Model's folder (or one inside it) is shown on the Model's page.
  const modelId = data?.modelId ?? null;
  useEffect(() => {
    if (modelId !== null) replaceRoute({ view: 'model', id: modelId, partId: null });
  }, [modelId]);

  return (
    <section className="page">
      <Breadcrumbs folder={path} />
      {error && <p className="error">{error}</p>}
      {data && data.folders.length === 0 && data.items.length === 0 && data.modelId === null && (
        <p className="empty">This folder has no STLs.</p>
      )}
      {data && data.folders.length > 0 && (
        <div className="folders">
          {data.folders.map((f) => (
            <FolderCard key={f.path} folder={f} />
          ))}
        </div>
      )}
      {data && data.items.length > 0 && (
        <div className="grid">
          {data.items.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      )}
    </section>
  );
}
