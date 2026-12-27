// API types shared by server and web.
//
// This package is TYPES ONLY. The server's compiled output imports it with
// `import type`, which is erased at build time; a runtime value exported from
// here would break `node dist/main.js` because the package ships .ts source.

/** A file in the library, as returned by the API. */
export interface LibraryFile {
  id: number;
  /** Path relative to the library root, always with forward slashes. */
  path: string;
  name: string;
  size: number;
  /** xxhash64 of the contents as hex; null until hashing finishes. */
  hash: string | null;
  hasThumbnail: boolean;
}

export interface HealthResponse {
  ok: true;
  libraryRoot: string;
}

/** STLs with identical contents at different paths. */
export interface DuplicateGroup {
  hash: string;
  /** Two or more, sorted by path. */
  files: LibraryFile[];
}
