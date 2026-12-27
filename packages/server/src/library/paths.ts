import { DomainError } from './errors.js';
import path from 'node:path';

export function isStl(p: string): boolean {
  return p.toLowerCase().endsWith('.stl');
}

/** Library-relative path with forward slashes, as stored in the database. */
export function toRelative(libraryRoot: string, absPath: string): string {
  return path.relative(libraryRoot, absPath).split(path.sep).join('/');
}

/**
 * Absolute path for a library-relative path. Throws if the result would
 * escape the library root, so API input can't reach other files on disk.
 */
export function toAbsolute(libraryRoot: string, relPath: string): string {
  const abs = path.resolve(libraryRoot, relPath);
  if (abs !== libraryRoot && !abs.startsWith(libraryRoot + path.sep)) {
    throw new DomainError(`Path escapes the library: ${relPath}`);
  }
  return abs;
}

/** True if library-relative `relPath` is strictly inside folder `folder` ('' is the library root). */
export function isInside(relPath: string, folder: string): boolean {
  return folder === '' ? relPath !== '' : relPath.startsWith(folder + '/');
}

/** True for a library-relative path in canonical form: no '.', '..', '//', or leading/trailing '/'. */
export function isNormalized(relPath: string): boolean {
  if (relPath === '') return true;
  return (
    path.posix.normalize(relPath) === relPath &&
    !relPath.startsWith('/') &&
    !relPath.endsWith('/') &&
    relPath !== '.' &&
    !relPath.startsWith('../') &&
    relPath !== '..'
  );
}

/** The folder containing `relPath` ('' for the library root). */
export function parentOf(relPath: string): string {
  const i = relPath.lastIndexOf('/');
  return i === -1 ? '' : relPath.slice(0, i);
}

/** `folder/name`, or just `name` in the library root. */
export function joinPath(folder: string, name: string): string {
  return folder === '' ? name : `${folder}/${name}`;
}
