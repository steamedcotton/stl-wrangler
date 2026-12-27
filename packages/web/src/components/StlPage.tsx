import { api } from '../lib/api';
import { parentOf } from '../lib/paths';
import { formatBytes } from '../lib/format';
import { TagList } from './TagList';
import { useFetch } from '../lib/useFetch';
import { Breadcrumbs } from './Breadcrumbs';
import { StlViewer } from './StlViewer';
import { useActions } from './useActions';

export function StlPage({ id, version }: { id: number; version: number }) {
  const { data, error } = useFetch(`stl:${id}`, version, () => api.stl(id));
  const actions = useActions();

  if (error) return <p className="error page">{error}</p>;
  if (!data) return null;
  const { item } = data;

  return (
    <section className="page">
      <Breadcrumbs folder={parentOf(item.path)} current={item.name} />
      <header className="detail-header">
        <h2>{item.name}</h2>
        <span className="card-meta">{formatBytes(item.size)}</span>
        <TagList tags={item.tags} links />
        <div className="toolbar inline">
          <button type="button" onClick={() => void actions.editTags([item])}>
            Edit tags
          </button>
          <button type="button" onClick={() => void actions.rename(item.path)}>
            Rename
          </button>
          <button type="button" onClick={() => void actions.moveTo([item.path])}>
            Move to…
          </button>
        </div>
      </header>
      <div className="viewer">
        <StlViewer url={api.fileContentUrl(id)} />
      </div>
    </section>
  );
}
