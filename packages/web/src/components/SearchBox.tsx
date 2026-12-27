import type { Route } from '../lib/route';
import { routeHref } from '../lib/route';

/**
 * The search box is driven by the route: typing updates `#/items?q=`, so the
 * results are linkable and Back works. Typing elsewhere opens the results.
 */
export function SearchBox({ route }: { route: Route }) {
  const query = route.view === 'items' ? route.query : '';

  const onChange = (value: string) => {
    const href = routeHref({ view: 'items', query: value });
    // One history entry per search, not per keystroke.
    if (route.view === 'items') window.location.replace(href);
    else window.location.assign(href);
  };

  return (
    <input
      className="search"
      type="search"
      placeholder="Search names, or #tag"
      aria-label="Search"
      value={query}
      onChange={(e) => onChange(e.target.value)}
      autoFocus={route.view === 'items'}
    />
  );
}
