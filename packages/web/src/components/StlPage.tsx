import { api } from '../lib/api';
import { formatBytes } from '../lib/format';
import { useFetch } from '../lib/useFetch';
import { Breadcrumbs } from './Breadcrumbs';
import { StlViewer } from './StlViewer';

const parentOf = (p: string) => p.split('/').slice(0, -1).join('/');

export function StlPage({ id, version }: { id: number; version: number }) {
  const { data, error } = useFetch(`stl:${id}`, version, () => api.stl(id));

  if (error) return <p className="error page">{error}</p>;
  if (!data) return null;
  const { item } = data;

  return (
    <section className="page">
      <Breadcrumbs folder={parentOf(item.path)} current={item.name} />
      <header className="detail-header">
        <h2>{item.name}</h2>
        <span className="card-meta">{formatBytes(item.size)}</span>
        {item.tags.length > 0 && (
          <ul className="tags">
            {item.tags.map((t) => (
              <li key={t}>#{t}</li>
            ))}
          </ul>
        )}
      </header>
      <div className="viewer">
        <StlViewer url={api.fileContentUrl(id)} />
      </div>
    </section>
  );
}
