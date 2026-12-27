import { useSyncExternalStore } from 'react';

// Hash-based routes, so the server needs no SPA fallback:
//   #/folder/<path>         a folder ('' or '#/' is the library root)
//   #/model/<id>[/part/<fileId>]
//   #/stl/<fileId>          a Standalone STL
export type Route =
  | { view: 'folder'; path: string }
  | { view: 'model'; id: number; partId: number | null }
  | { view: 'stl'; id: number };

const ROOT: Route = { view: 'folder', path: '' };

export function parseRoute(hash: string): Route {
  const segments = hash.replace(/^#\/?/, '').split('/').filter((s) => s !== '');
  const [view, ...rest] = segments;
  const id = Number(rest[0]);
  switch (view) {
    case 'folder':
      try {
        return { view, path: rest.map(decodeURIComponent).join('/') };
      } catch {
        return ROOT;
      }
    case 'model':
      if (!Number.isInteger(id)) return ROOT;
      return { view, id, partId: rest[1] === 'part' && Number.isInteger(Number(rest[2])) ? Number(rest[2]) : null };
    case 'stl':
      return Number.isInteger(id) ? { view, id } : ROOT;
    default:
      return ROOT;
  }
}

export function routeHref(route: Route): string {
  switch (route.view) {
    case 'folder':
      return route.path === '' ? '#/' : `#/folder/${route.path.split('/').map(encodeURIComponent).join('/')}`;
    case 'model':
      return `#/model/${route.id}${route.partId === null ? '' : `/part/${route.partId}`}`;
    case 'stl':
      return `#/stl/${route.id}`;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}

/** Navigates without adding a history entry (e.g. a folder that turned out to be a Model). */
export function replaceRoute(route: Route): void {
  window.location.replace(routeHref(route));
}
