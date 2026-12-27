import { routeHref } from '../lib/route';

/** An Item's tags. As links, each opens the Items with that tag. */
export function TagList({ tags, links = false }: { tags: string[]; links?: boolean }) {
  if (tags.length === 0) return null;
  return (
    <ul className="tags">
      {tags.map((t) => (
        <li key={t}>{links ? <a href={routeHref({ view: 'items', query: `#${t}` })}>#{t}</a> : `#${t}`}</li>
      ))}
    </ul>
  );
}
