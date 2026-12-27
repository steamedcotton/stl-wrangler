import { routeHref } from '../lib/route';

/** Library › folder › folder › `current`. Every folder is a link. */
export function Breadcrumbs({ folder, current }: { folder: string; current?: string }) {
  const parts = folder === '' ? [] : folder.split('/');
  const trail = [
    { name: 'Library', path: '' },
    ...parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') })),
  ];
  return (
    <nav className="breadcrumbs" aria-label="Folder">
      {trail.map((crumb, i) => {
        const isLast = current === undefined && i === trail.length - 1;
        return (
          <span key={crumb.path}>
            {i > 0 && <span className="sep">/</span>}
            {isLast ? (
              <span aria-current="page">{crumb.name}</span>
            ) : (
              <a href={routeHref({ view: 'folder', path: crumb.path })}>{crumb.name}</a>
            )}
          </span>
        );
      })}
      {current !== undefined && (
        <span>
          <span className="sep">/</span>
          <span aria-current="page">{current}</span>
        </span>
      )}
    </nav>
  );
}
