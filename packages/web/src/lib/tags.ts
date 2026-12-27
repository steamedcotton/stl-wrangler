// Mirrors normalizeTag in packages/server/src/library/tags.ts, so the editor
// shows what will be saved. The server has the final say.

const TAG_PATTERN = /^[\p{Ll}\p{Lo}\p{N}]+(-[\p{Ll}\p{Lo}\p{N}]+)*$/u;
const MAX_TAG_LENGTH = 40;

/** `#Dungeons & Dragons` → `dungeons-dragons`; null if nothing usable is left. */
export function normalizeTag(input: string): string | null {
  const tag = input
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
  if (tag === '' || !TAG_PATTERN.test(tag) || [...tag].length > MAX_TAG_LENGTH) return null;
  return tag;
}

/** Adds `#tag` to a search query, or takes it out if it's already there. */
export function toggleTagInQuery(query: string, tag: string): string {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t !== '');
  const has = terms.some((t) => t.toLowerCase() === `#${tag}`);
  const next = has ? terms.filter((t) => t.toLowerCase() !== `#${tag}`) : [...terms, `#${tag}`];
  return next.join(' ');
}

export function queryHasTag(query: string, tag: string): boolean {
  return query.split(/\s+/).some((t) => t.toLowerCase() === `#${tag}`);
}
