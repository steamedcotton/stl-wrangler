import { and, asc, count, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Conn } from '../db/client.js';
import { files } from '../db/schema.js';

type FileRow = typeof files.$inferSelect;

/** Present STLs that share their contents with another present STL, grouped by hash. */
export function findDuplicates(conn: Conn): { hash: string; files: FileRow[] }[] {
  const present = and(isNull(files.missingSince), isNotNull(files.hash));
  const dupHashes = conn
    .select({ hash: files.hash })
    .from(files)
    .where(present)
    .groupBy(files.hash)
    .having(gt(count(), 1));
  const rows = conn
    .select()
    .from(files)
    .where(and(present, inArray(files.hash, dupHashes)))
    .orderBy(asc(files.hash), asc(files.path))
    .all();

  const groups = new Map<string, FileRow[]>();
  for (const r of rows) {
    const list = groups.get(r.hash!) ?? [];
    list.push(r);
    groups.set(r.hash!, list);
  }
  return [...groups].map(([hash, list]) => ({ hash, files: list }));
}
