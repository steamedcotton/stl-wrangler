import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { routeHref } from '../lib/route';
import { useSelection } from '../lib/selection';
import { queryHasTag, toggleTagInQuery } from '../lib/tags';
import { useDebounced } from '../lib/useDebounced';
import { useFetch } from '../lib/useFetch';
import { ItemCard } from './ItemCard';
import { Selectable } from './Selectable';
import { useActions } from './useActions';

const PAGE = 60;
const TAG_BAR_SIZE = 20;

/** All Items, or the Items matching `query`. Select some to tag or move them together. */
export function ItemsView({ query, version }: { query: string; version: number }) {
  const settled = useDebounced(query.trim(), 200);
  const actions = useActions();
  // How many results to show; back to one page whenever the query changes.
  const [shown, setShown] = useState({ query: settled, limit: PAGE });
  const limit = shown.query === settled ? shown.limit : PAGE;

  const { data, error } = useFetch(`items:${settled}`, `${version}:${limit}`, () => api.items(settled, limit));
  const { data: tags } = useFetch('tags', version, () => api.tags());

  const results = data?.items ?? [];
  const selection = useSelection(
    `items:${settled}`,
    results.map((i) => i.path),
  );
  const chosen = results.filter((i) => selection.isSelected(i.path));
  const selecting = chosen.length > 0;
  const done = (changed: boolean) => changed && selection.clear();

  const { clear } = selection;
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, clear]);

  return (
    <section className="page">
      <header className="detail-header">
        <h2>{settled === '' ? 'All Items' : 'Search'}</h2>
        {data && (
          <span className="card-meta">
            {data.total} {data.total === 1 ? 'Item' : 'Items'}
            {settled !== '' && <> for “{settled}”</>}
          </span>
        )}
        {results.length > 0 && !selecting && (
          <div className="toolbar inline">
            <button type="button" onClick={selection.selectAll}>
              Select {data && data.total > results.length ? 'shown' : 'all'}
            </button>
          </div>
        )}
      </header>

      {tags && tags.length > 0 && (
        <ul className="tag-bar" aria-label="Filter by tag">
          {tags.slice(0, TAG_BAR_SIZE).map((t) => (
            <li key={t.name}>
              <a
                className={queryHasTag(query, t.name) ? 'active' : undefined}
                href={routeHref({ view: 'items', query: toggleTagInQuery(query, t.name) })}
              >
                #{t.name} <small>{t.count}</small>
              </a>
            </li>
          ))}
        </ul>
      )}

      {selecting && (
        <div className="action-bar" role="toolbar" aria-label="Selection">
          <span>{chosen.length} selected</span>
          <button type="button" onClick={() => void actions.editTags(chosen).then(done)}>
            Tag…
          </button>
          <button type="button" onClick={() => void actions.moveTo(chosen.map((i) => i.path)).then(done)}>
            Move to…
          </button>
          <button type="button" onClick={() => void actions.deleteToTrash(chosen.map((i) => i.path)).then(done)}>
            Move to Trash…
          </button>
          <button type="button" className="link" onClick={selection.clear}>
            Clear
          </button>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {data && data.total === 0 && <p className="empty">Nothing matches.</p>}
      {results.length > 0 && (
        <div className="grid">
          {results.map((item) => (
            <Selectable
              key={item.id}
              label={item.name}
              selected={selection.isSelected(item.path)}
              selecting={selecting}
              onClick={(shift) => selection.click(item.path, shift)}
            >
              <ItemCard item={item} matchedParts={item.matchedParts} showSet />
            </Selectable>
          ))}
        </div>
      )}
      {data && results.length < data.total && (
        <button className="more" onClick={() => setShown({ query: settled, limit: limit + PAGE })}>
          Show more ({data.total - results.length} left)
        </button>
      )}
    </section>
  );
}
