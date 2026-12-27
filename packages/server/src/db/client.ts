import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';

export type Db = ReturnType<typeof openDb>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** The database or a transaction on it: domain helpers accept either. */
export type Conn = Db | Tx;

// Resolves to packages/server/drizzle from both src/db (tsx) and dist/db (built).
const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Opens (or creates) the database and applies pending migrations. Use ':memory:' in tests. */
export function openDb(filename: string) {
  const sqlite = new Database(filename);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  return db;
}
