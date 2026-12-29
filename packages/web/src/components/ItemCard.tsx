import type { FolderSummary, ItemSummary } from '@stl-wrangler/shared';
import { formatBytes } from '../lib/format';
import { TagList } from './TagList';
import { routeHref } from '../lib/route';

function itemHref(item: ItemSummary): string {
  switch (item.kind) {
    case 'set':
      // A Set's page is its folder, with the Set's header.
      return routeHref({ view: 'folder', path: item.path });
    case 'model':
      return routeHref({ view: 'model', id: item.modelId!, partId: null });
    case 'stl':
      return routeHref({ view: 'stl', id: item.fileId! });
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function metaOf(item: ItemSummary): string {
  switch (item.kind) {
    case 'set':
      return `${plural(item.modelCount, 'Model')} · ${plural(item.partCount, 'STL')} · ${formatBytes(item.size)}`;
    case 'model':
      return `${plural(item.partCount, 'part')} · ${formatBytes(item.size)}`;
    case 'stl':
      return formatBytes(item.size);
  }
}

export function Cover({ url, alt }: { url: string | null; alt: string }) {
  return (
    <div className="cover">
      {url ? <img src={url} alt={alt} loading="lazy" /> : <span className="cover-pending">Rendering…</span>}
    </div>
  );
}

/**
 * `matchedParts`: Parts whose names matched a search, shown under the name.
 * `showSet`: say which Model Set the Item is in (off inside the Set's own folders).
 */
export function ItemCard({
  item,
  matchedParts = [],
  showSet = false,
}: {
  item: ItemSummary;
  matchedParts?: string[];
  showSet?: boolean;
}) {
  return (
    <a className="card" href={itemHref(item)}>
      <Cover url={item.coverUrl} alt="" />
      <div className="card-body">
        <div className="card-title" title={item.name}>
          {item.kind === 'model' && <span className="badge">Model</span>}
          {item.kind === 'set' && <span className="badge set">Model Set</span>}
          {item.name}
        </div>
        <div className="card-meta">{metaOf(item)}</div>
        {showSet && item.inSet && (
          <div className="card-hint" title={item.inSet.path}>
            in {item.inSet.name}
          </div>
        )}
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
