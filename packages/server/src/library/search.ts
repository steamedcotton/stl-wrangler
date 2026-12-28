import type { ItemSummary, SearchResponse, SearchResult } from '@stl-wrangler/shared';
import { and, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import path from 'node:path';
import type { Db } from '../db/client.js';
import { files, models } from '../db/schema.js';
import { modelSummaries, stlSummaries, type LibraryContext } from './browse.js';

// Search over Item names. Plain words match Model names, Standalone STL names
// and Part names (substring, case- and accent-insensitive); `#tag` terms keep
// only Items with that tag. An Item matches when every word matches its own
// name or one of its Parts' names.

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

export function parseQuery(query: string): { words: string[]; tags: string[] } {
  const words: string[] = [];
  const tags: string[] = [];
  for (const token of query.trim().split(/\s+/)) {
    if (token.startsWith('#')) {
      if (token.length > 1) tags.push(token.slice(1).toLowerCase());
    } else if (token !== '') {
      words.push(token);
    }
  }
  return { words, tags };
}

type Key = string; // 'model:<modelId>' or 'stl:<fileId>'

interface Candidate {
  kind: 'model' | 'stl';
  id: number;
  name: string;
  /** Whether the Item's own name matched every word (ranks it first). */
  selfMatch: boolean;
  matchedParts: Set<string>;
}

/** Condition on `name_index` for one word. */
function nameMatches(word: string): SQL {
  // The trigram index answers MATCH for 3+ characters, folding case and
  // accents. Shorter words fall back to LIKE (a scan, case-folding ASCII only).
  if ([...word].length >= 3) return sql`name_index MATCH ${'"' + word.replaceAll('"', '""') + '"'}`;
  return sql`name_index.name LIKE ${'%' + word.replace(/[\\%_]/g, '\\$&') + '%'} ESCAPE '\\'`;
}

/** Present Items matching one word, with which Parts matched. */
function matchWord(db: Db, word: string): Map<Key, { name: string; self: boolean; parts: string[] }> {
  const result = new Map<Key, { name: string; self: boolean; parts: string[] }>();

  const fileHits = db.all<{ id: number; path: string; modelId: number | null; modelPath: string | null }>(sql`
    SELECT f.id AS id, f.path AS path, f.model_id AS modelId, m.path AS modelPath
    FROM name_index
    JOIN files f ON f.id = name_index.rowid / 2 AND name_index.rowid % 2 = 0
    LEFT JOIN models m ON m.id = f.model_id
    WHERE ${nameMatches(word)} AND f.missing_since IS NULL
      AND (f.model_id IS NULL OR m.missing_since IS NULL)`);
  for (const f of fileHits) {
    if (f.modelId === null) {
      result.set(`stl:${f.id}`, { name: path.posix.basename(f.path), self: true, parts: [] });
    } else {
      const key = `model:${f.modelId}`;
      const hit = result.get(key) ?? { name: path.posix.basename(f.modelPath!), self: false, parts: [] };
      hit.parts.push(f.path.slice(f.modelPath!.length + 1));
      result.set(key, hit);
    }
  }

  const modelHits = db.all<{ id: number; path: string }>(sql`
    SELECT m.id AS id, m.path AS path
    FROM name_index
    JOIN models m ON m.id = (name_index.rowid - 1) / 2 AND name_index.rowid % 2 = 1
    WHERE ${nameMatches(word)} AND m.missing_since IS NULL`);
  for (const m of modelHits) {
    const key = `model:${m.id}`;
    const hit = result.get(key);
    // The Model's own name matched: its Parts needn't be pointed out for this word.
    result.set(key, { name: path.posix.basename(m.path), self: true, parts: hit?.parts ?? [] });
  }
  for (const hit of result.values()) if (hit.self) hit.parts = [];
  return result;
}

/** Keys of present Items that have every one of `tags`. */
function withTags(db: Db, tags: string[]): Set<Key> {
  const rows = db.all<{ modelId: number | null; fileId: number | null }>(sql`
    SELECT i.model_id AS modelId, i.file_id AS fileId
    FROM items i
    JOIN item_tags it ON it.item_id = i.id
    JOIN tags t ON t.id = it.tag_id
    WHERE t.name IN (${sql.join(
      tags.map((t) => sql`${t}`),
      sql`, `,
    )})
    GROUP BY i.id
    HAVING count(DISTINCT t.name) = ${tags.length}`);
  return new Set(rows.map((r) => (r.modelId !== null ? `model:${r.modelId}` : `stl:${r.fileId}`)));
}

/** Every present Item: Models and Standalone STLs. */
function allItems(db: Db): Map<Key, Candidate> {
  const result = new Map<Key, Candidate>();
  for (const m of db
    .select({ id: models.id, path: models.path })
    .from(models)
    .where(isNull(models.missingSince))
    .all()) {
    result.set(`model:${m.id}`, {
      kind: 'model',
      id: m.id,
      name: path.posix.basename(m.path),
      selfMatch: true,
      matchedParts: new Set(),
    });
  }
  const stls = db
    .select({ id: files.id, path: files.path })
    .from(files)
    .where(and(isNull(files.missingSince), isNull(files.modelId)))
    .all();
  for (const f of stls) {
    result.set(`stl:${f.id}`, {
      kind: 'stl',
      id: f.id,
      name: path.posix.basename(f.path),
      selfMatch: true,
      matchedParts: new Set(),
    });
  }
  return result;
}

function candidates(db: Db, words: string[], tags: string[]): Map<Key, Candidate> {
  let result: Map<Key, Candidate>;
  if (words.length === 0) {
    result = allItems(db);
  } else {
    result = new Map();
    words.forEach((word, i) => {
      const hits = matchWord(db, word);
      if (i === 0) {
        for (const [key, hit] of hits) {
          const [kind, id] = key.split(':') as ['model' | 'stl', string];
          result.set(key, {
            kind,
            id: Number(id),
            name: hit.name,
            selfMatch: hit.self,
            matchedParts: new Set(hit.parts),
          });
        }
        return;
      }
      for (const [key, c] of result) {
        const hit = hits.get(key);
        if (!hit) {
          result.delete(key);
          continue;
        }
        c.selfMatch &&= hit.self;
        for (const p of hit.parts) c.matchedParts.add(p);
      }
    });
  }
  if (tags.length > 0) {
    const tagged = withTags(db, tags);
    for (const key of result.keys()) if (!tagged.has(key)) result.delete(key);
  }
  return result;
}

export async function searchItems(
  ctx: LibraryContext,
  query: string,
  { offset = 0, limit = 60 }: { offset?: number; limit?: number } = {},
): Promise<SearchResponse> {
  const { words, tags } = parseQuery(query);
  const ranked = [...candidates(ctx.db, words, tags).values()].sort(
    (a, b) => Number(b.selfMatch) - Number(a.selfMatch) || byName(a.name, b.name),
  );
  const page = ranked.slice(offset, offset + limit);

  const modelIds = page.filter((c) => c.kind === 'model').map((c) => c.id);
  const fileIds = page.filter((c) => c.kind === 'stl').map((c) => c.id);
  const modelRows = modelIds.length > 0 ? ctx.db.select().from(models).where(inArray(models.id, modelIds)).all() : [];
  const fileRows = fileIds.length > 0 ? ctx.db.select().from(files).where(inArray(files.id, fileIds)).all() : [];
  const summaries = new Map<Key, ItemSummary>();
  for (const s of await modelSummaries(ctx, modelRows)) summaries.set(`model:${s.modelId}`, s);
  for (const s of await stlSummaries(ctx, fileRows)) summaries.set(`stl:${s.fileId}`, s);

  const items: SearchResult[] = page.flatMap((c) => {
    const summary = summaries.get(`${c.kind}:${c.id}`);
    return summary ? [{ ...summary, matchedParts: [...c.matchedParts].sort(byName) }] : [];
  });
  return { query, total: ranked.length, items };
}
