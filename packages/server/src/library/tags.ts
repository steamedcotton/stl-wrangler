import type { TagCount } from '@stl-wrangler/shared';
import { and, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { Conn, Db } from '../db/client.js';
import { items, itemTags, tags } from '../db/schema.js';
import { DomainError } from './errors.js';

// Tags are flat, lowercase labels on Items: letters, digits and '-'. A tag
// exists only while some Item uses it. (The web app mirrors normalizeTag in
// packages/web/src/lib/tags.ts so it can show what will be saved.)

const TAG_PATTERN = /^[\p{Ll}\p{Lo}\p{N}]+(-[\p{Ll}\p{Lo}\p{N}]+)*$/u;
export const MAX_TAG_LENGTH = 40;

/**
 * `#Dungeons & Dragons` → `dungeons-dragons`. Throws if nothing usable is left.
 * Spaces and underscores become '-'; other punctuation is dropped.
 */
export function normalizeTag(input: string): string {
  const tag = input
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
  if (tag === '' || !TAG_PATTERN.test(tag)) throw new DomainError(`Not a usable tag: “${input}”`);
  if ([...tag].length > MAX_TAG_LENGTH) throw new DomainError(`Tags can be at most ${MAX_TAG_LENGTH} characters`);
  return tag;
}

/** Deletes tags no Item uses any more. */
export function pruneTags(conn: Conn): void {
  conn
    .delete(tags)
    .where(
      notExists(
        conn
          .select({ one: sql`1` })
          .from(itemTags)
          .where(eq(itemTags.tagId, tags.id)),
      ),
    )
    .run();
}

/**
 * Adds and removes tags on every Item in `itemIds`, all or nothing. A tag in
 * both lists is added. Returns each Item's tags afterwards.
 */
export function tagItems(
  db: Db,
  itemIds: number[],
  changes: { add?: string[]; remove?: string[] },
): { id: number; tags: string[] }[] {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) throw new DomainError('No Items given');
  const add = [...new Set((changes.add ?? []).map(normalizeTag))];
  const remove = [...new Set((changes.remove ?? []).map(normalizeTag))].filter((t) => !add.includes(t));

  return db.transaction((tx) => {
    const found = tx.select({ id: items.id }).from(items).where(inArray(items.id, ids)).all();
    if (found.length !== ids.length) throw new DomainError('Some of these Items no longer exist');

    if (remove.length > 0) {
      const removeIds = tx
        .select({ id: tags.id })
        .from(tags)
        .where(inArray(tags.name, remove))
        .all()
        .map((t) => t.id);
      if (removeIds.length > 0) {
        tx.delete(itemTags)
          .where(and(inArray(itemTags.itemId, ids), inArray(itemTags.tagId, removeIds)))
          .run();
      }
    }
    if (add.length > 0) {
      tx.insert(tags)
        .values(add.map((name) => ({ name })))
        .onConflictDoNothing()
        .run();
      const addIds = tx
        .select({ id: tags.id })
        .from(tags)
        .where(inArray(tags.name, add))
        .all()
        .map((t) => t.id);
      tx.insert(itemTags)
        .values(ids.flatMap((itemId) => addIds.map((tagId) => ({ itemId, tagId }))))
        .onConflictDoNothing()
        .run();
    }
    pruneTags(tx);

    const rows = tx
      .select({ itemId: itemTags.itemId, name: tags.name })
      .from(itemTags)
      .innerJoin(tags, eq(tags.id, itemTags.tagId))
      .where(inArray(itemTags.itemId, ids))
      .all();
    return ids.map((id) => ({
      id,
      tags: rows
        .filter((r) => r.itemId === id)
        .map((r) => r.name)
        .sort(),
    }));
  });
}

/** Tags in use on present Items, most used first. */
export function listTags(db: Db): TagCount[] {
  return db.all<TagCount>(sql`
    SELECT t.name AS name, count(DISTINCT i.id) AS count
    FROM tags t
    JOIN item_tags it ON it.tag_id = t.id
    JOIN items i ON i.id = it.item_id
    LEFT JOIN models m ON m.id = i.model_id
    LEFT JOIN files f ON f.id = i.file_id
    WHERE (m.id IS NOT NULL AND m.missing_since IS NULL)
       OR (f.id IS NOT NULL AND f.missing_since IS NULL AND f.model_id IS NULL)
    GROUP BY t.id
    ORDER BY count DESC, t.name`);
}
