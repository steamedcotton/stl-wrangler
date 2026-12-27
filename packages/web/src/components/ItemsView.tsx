import { useState } from 'react';
import { api } from '../lib/api';
import { useDebounced } from '../lib/useDebounced';
import { useFetch } from '../lib/useFetch';
import { ItemCard } from './ItemCard';

const PAGE = 60;

/** All Items, or the Items matching `query`. */
export function ItemsView({ query, version }: { query: string; version: number }) {
  const settled = useDebounced(query.trim(), 200);
  // How many results to show; back to one page whenever the query changes.
  const [shown, setShown] = useState({ query: settled, limit: PAGE });
  const limit = shown.query === settled ? shown.limit : PAGE;

  const { data, error } = useFetch(`items:${settled}`, `${version}:${limit}`, () => api.items(settled, limit));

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
      </header>
      {error && <p className="error">{error}</p>}
      {data && data.total === 0 && <p className="empty">Nothing matches.</p>}
      {data && data.items.length > 0 && (
        <div className="grid">
          {data.items.map((item) => (
            <ItemCard key={item.id} item={item} matchedParts={item.matchedParts} />
          ))}
        </div>
      )}
      {data && data.items.length < data.total && (
        <button className="more" onClick={() => setShown({ query: settled, limit: limit + PAGE })}>
          Show more ({data.total - data.items.length} left)
        </button>
      )}
    </section>
  );
}
