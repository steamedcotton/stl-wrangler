import type { CommitUploadResult, StagedFile, StagedUpload } from '@stl-wrangler/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { files } from '../db/schema.js';
import { isDataPath, type LibraryContext } from './browse.js';
import { DomainError } from './errors.js';
import { createHasher } from './hash.js';
import { containingModel, markModel } from './models.js';
import { createFolder, validName } from './organize.js';
import { isNormalized, isStl, joinPath, parentOf, toAbsolute } from './paths.js';
import { fileSeen } from './sync.js';

// Uploads, in two steps so the user can see Duplicates before anything is
// added. stage() streams files into <dataDir>/staging (hashing as they
// arrive; the watcher ignores the data folder), commit() renames them into
// the library, which is instant because staging is on the same disk.

const EXPIRES_MS = 60 * 60 * 1000;

interface Staged extends StagedUpload {
  dir: string;
  hashes: (string | null)[];
  timer: NodeJS.Timeout;
}

export interface IncomingFile {
  /** Relative path as sent by the browser, e.g. `arms/left.stl`. */
  path: string;
  stream: Readable;
}

/** Checks a relative upload path segment by segment. Returns it normalized. */
function uploadPath(raw: string): string {
  const segments = raw
    .replaceAll('\\', '/')
    .split('/')
    .filter((s) => s !== '');
  if (segments.length === 0) throw new DomainError('The file has no name');
  const clean = segments.map(validName).join('/');
  if (!isStl(clean)) throw new DomainError('Only STL files can be added');
  return clean;
}

/** `arms/left.stl` → `arms/left (2).stl` */
function withNumber(rel: string, n: number): string {
  const ext = path.posix.extname(rel);
  return `${rel.slice(0, rel.length - ext.length)} (${n})${ext}`;
}

async function exists(abs: string): Promise<boolean> {
  return (await lstat(abs).catch(() => null)) !== null;
}

/** A path under `folder` that is free on disk and not in `taken`, based on `rel`. */
async function freePath(libraryRoot: string, folder: string, rel: string, taken: Set<string>): Promise<string> {
  let candidate = rel;
  for (let n = 2; taken.has(candidate) || (await exists(toAbsolute(libraryRoot, joinPath(folder, candidate)))); n++) {
    candidate = withNumber(rel, n);
  }
  taken.add(candidate);
  return candidate;
}

async function assertFolder(ctx: LibraryContext, folder: string): Promise<void> {
  if (!isNormalized(folder) || isDataPath(folder)) throw new DomainError(`Not a usable folder: ${folder}`);
  if (!(await stat(toAbsolute(ctx.libraryRoot, folder)).catch(() => null))?.isDirectory()) {
    throw new DomainError(`Not a folder: ${folder || 'the library'}`);
  }
}

export class Uploads {
  private readonly staged = new Map<string, Staged>();
  private readonly stagingDir: string;

  constructor(private readonly ctx: LibraryContext) {
    this.stagingDir = path.join(ctx.dataDir, 'staging');
  }

  /** Deletes staged files left over from a previous run. */
  async clearStaging(): Promise<void> {
    await rm(this.stagingDir, { recursive: true, force: true });
  }

  async stage(folder: string, incoming: AsyncIterable<IncomingFile>): Promise<StagedUpload> {
    await assertFolder(this.ctx, folder);
    const id = randomUUID();
    const dir = path.join(this.stagingDir, id);
    await mkdir(dir, { recursive: true });

    const staged: StagedFile[] = [];
    const hashes: (string | null)[] = [];
    const planned = new Set<string>();
    try {
      for await (const { path: raw, stream } of incoming) {
        const index = staged.length;
        let rel: string;
        try {
          rel = uploadPath(raw);
        } catch (err) {
          // Drain it, or the rest of the request never arrives.
          stream.resume();
          await finished(stream);
          staged.push({
            index,
            path: raw,
            size: 0,
            rejected: (err as Error).message,
            duplicates: [],
            duplicatesInUpload: [],
            renamedTo: null,
          });
          hashes.push(null);
          continue;
        }

        const hasher = await createHasher();
        let size = 0;
        const tap = new Transform({
          transform(chunk: Buffer, _enc, done) {
            hasher.update(chunk);
            size += chunk.length;
            done(null, chunk);
          },
        });
        await pipeline(stream, tap, createWriteStream(path.join(dir, String(index))));
        const hash = hasher.digest();

        const duplicates = this.ctx.db
          .select({ path: files.path })
          .from(files)
          .where(and(eq(files.hash, hash), isNull(files.missingSince)))
          .all()
          .map((f) => f.path)
          .sort();
        const duplicatesInUpload = staged.filter((_, i) => hashes[i] === hash).map((f) => f.path);
        const saveAs = await freePath(this.ctx.libraryRoot, folder, rel, planned);
        staged.push({
          index,
          path: rel,
          size,
          rejected: null,
          duplicates,
          duplicatesInUpload,
          renamedTo: saveAs === rel ? null : saveAs,
        });
        hashes.push(hash);
      }
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw err;
    }

    const timer = setTimeout(() => void this.discard(id), EXPIRES_MS).unref();
    this.staged.set(id, { id, folder, files: staged, dir, hashes, timer });
    return { id, folder, files: staged };
  }

  /** Adds staged files to the library, optionally as a new Model. */
  async commit(
    id: string,
    { skip = [], newModel }: { skip?: number[]; newModel?: string } = {},
  ): Promise<CommitUploadResult> {
    const upload = this.staged.get(id);
    if (!upload) throw new DomainError('This upload has expired. Please upload the files again.');
    const chosen = upload.files.filter((f) => f.rejected === null && !skip.includes(f.index));
    if (chosen.length === 0) throw new DomainError('There is nothing to add');

    // The disk may have changed since staging: check again.
    await assertFolder(this.ctx, upload.folder);
    let folder = upload.folder;
    if (newModel !== undefined) {
      const enclosing = containingModel(this.ctx.db, joinPath(folder, '_'));
      if (enclosing)
        throw new DomainError(`A Model can’t be made inside the Model ${path.posix.basename(enclosing.path)}`);
      folder = await createFolder(this.ctx, folder, newModel);
    }

    const taken = new Set<string>();
    const added: string[] = [];
    for (const f of chosen) {
      const rel = joinPath(folder, await freePath(this.ctx.libraryRoot, folder, f.path, taken));
      await mkdir(toAbsolute(this.ctx.libraryRoot, parentOf(rel)), { recursive: true });
      await rename(path.join(upload.dir, String(f.index)), toAbsolute(this.ctx.libraryRoot, rel));
      // Record it now; the watcher's later 'add' finds it up to date.
      await fileSeen(this.ctx.db, this.ctx.libraryRoot, rel, upload.hashes[f.index]!);
      added.push(rel);
    }
    const modelId = newModel !== undefined ? markModel(this.ctx.db, this.ctx.libraryRoot, folder).id : null;

    await this.discard(id);
    return { folder, paths: added, modelId };
  }

  async discard(id: string): Promise<void> {
    const upload = this.staged.get(id);
    if (!upload) return;
    clearTimeout(upload.timer);
    this.staged.delete(id);
    await rm(upload.dir, { recursive: true, force: true });
  }
}
