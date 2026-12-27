import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

/** Name of the folder inside the library that holds the app's own data. */
export const DATA_DIR_NAME = '.stl-wrangler';

export interface Config {
  /** Absolute path of the STL directory the app manages. */
  libraryRoot: string;
  /** `<libraryRoot>/.stl-wrangler`: SQLite database and cached thumbnails. */
  dataDir: string;
  host: string;
  port: number;
}

export function loadConfig(argv = process.argv.slice(2), env = process.env): Config {
  const root = argv[0] ?? env.STL_LIBRARY;
  if (!root) {
    throw new Error('No library directory given. Pass it as an argument or set STL_LIBRARY.');
  }
  const libraryRoot = path.resolve(root);
  if (!existsSync(libraryRoot) || !statSync(libraryRoot).isDirectory()) {
    throw new Error(`Library directory does not exist: ${libraryRoot}`);
  }
  return {
    libraryRoot,
    dataDir: path.join(libraryRoot, DATA_DIR_NAME),
    // Local-only app: bind to loopback unless told otherwise.
    host: env.HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? 4321),
  };
}
