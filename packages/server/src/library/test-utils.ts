import { eq } from 'drizzle-orm';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Db } from '../db/client.js';
import { files, items, itemTags, models, photos, tags } from '../db/schema.js';

// Test-only helpers for setting up a library on disk and reading back records.

export async function put(root: string, rel: string, contents: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), contents);
}

export function fileByPath(db: Db, rel: string) {
  return db.select().from(files).where(eq(files.path, rel)).get()!;
}

export function modelByPath(db: Db, rel: string) {
  return db.select().from(models).where(eq(models.path, rel)).get()!;
}

type Target = { fileId: number } | { modelId: number };

export function itemOf(db: Db, target: Target) {
  const where = 'fileId' in target ? eq(items.fileId, target.fileId) : eq(items.modelId, target.modelId);
  return db.select().from(items).where(where).get();
}

export function addTag(db: Db, target: Target, name: string): void {
  const item = itemOf(db, target)!;
  db.insert(tags).values({ name }).onConflictDoNothing().run();
  const tag = db.select().from(tags).where(eq(tags.name, name)).get()!;
  db.insert(itemTags).values({ itemId: item.id, tagId: tag.id }).run();
}

export function tagNames(db: Db, target: Target): string[] {
  const item = itemOf(db, target);
  if (!item) return [];
  return db
    .select({ name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(eq(itemTags.itemId, item.id))
    .all()
    .map((r) => r.name)
    .sort();
}

export function addPhoto(db: Db, target: Target, storedName: string): void {
  db.insert(photos)
    .values({ itemId: itemOf(db, target)!.id, storedName, createdAt: new Date() })
    .run();
}

export function photoNames(db: Db, target: Target): string[] {
  const item = itemOf(db, target);
  if (!item) return [];
  return db
    .select({ name: photos.storedName })
    .from(photos)
    .where(eq(photos.itemId, item.id))
    .all()
    .map((r) => r.name)
    .sort();
}
