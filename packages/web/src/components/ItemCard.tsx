import type { FolderSummary, ItemSummary } from '@stl-wrangler/shared';
import { formatBytes } from '../lib/format';
import { TagList } from './TagList';
import { routeHref } from '../lib/route';

function itemHref(item: ItemSummary): string {
  return item.kind === 'model'
    ? routeHref({ view: 'model', id: item.modelId!, partId: null })
    : routeHref({ view: 'stl', id: item.fileId! });
}

export function Cover({ url, alt }: { url: string | null; alt: string }) {
  return (
    <div className="cover">
      {url ? <img src={url} alt={alt} loading="lazy" /> : <span className="cover-pending">Rendering…</span>}
    </div>
  );
}

/** `matchedParts`: Parts whose names matched a search, shown under the name. */
export function ItemCard({ item, matchedParts = [] }: { item: ItemSummary; matchedParts?: string[] }) {
  const meta =
    item.kind === 'model'
      ? `${item.partCount} ${item.partCount === 1 ? 'part' : 'parts'} · ${formatBytes(item.size)}`
      : formatBytes(item.size);
  return (
    <a className="card" href={itemHref(item)}>
      <Cover url={item.coverUrl} alt="" />
      <div className="card-body">
        <div className="card-title" title={item.name}>
          {item.kind === 'model' && <span className="badge">Model</span>}
          {item.name}
        </div>
        <div className="card-meta">{meta}</div>
        {matchedParts.length > 0 && (
          <div className="card-hint" title={matchedParts.join('\n')}>
            matched: {matchedParts[0]}
            {matchedParts.length > 1 && ` +${matchedParts.length - 1}`}
          </div>
        )}
        <TagList tags={item.tags} />
      </div>
    </a>
  );
}

export function FolderCard({ folder }: { folder: FolderSummary }) {
  return (
    <a className="folder" href={routeHref({ view: 'folder', path: folder.path })}>
      {folder.coverUrl ? (
        <img className="folder-cover" src={folder.coverUrl} alt="" loading="lazy" />
      ) : (
        <span className="folder-icon" aria-hidden>
          ▸
        </span>
      )}
      <span className="folder-name" title={folder.name}>
        {folder.name}
      </span>
      <span className="card-meta">
        {folder.stlCount} STL{folder.stlCount === 1 ? '' : 's'}
      </span>
    </a>
  );
}
