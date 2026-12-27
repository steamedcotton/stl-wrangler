# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Run from the repo root. Requires Node 22.12+.

```sh
npm install
STL_LIBRARY=/path/to/stls npm run dev   # Fastify on :4321 (tsx watch) + Vite on :5173; open :5173
npm run build                           # web → packages/web/dist, server → packages/server/dist
npm start -- /path/to/stls              # built server on :4321, also serves the built frontend
npm run typecheck                       # tsc on every package (tsconfigs are noEmit)
npm run lint
npm run format                          # Prettier on source and config files; format:check to only check
npm test                                # all Vitest projects (server, web)
npx vitest run packages/server/src/library/sync.test.ts   # one file
npx vitest run -t "re-links metadata"                     # tests by name
npx vitest run --project server                           # one package
npm run db:generate                     # after editing packages/server/src/db/schema.ts
```

The library directory comes from the first CLI argument or `STL_LIBRARY`. `HOST` (default `127.0.0.1`) and `PORT` (default `4321`) are optional.

Formatting is Prettier with the repo's `.prettierrc` (single quotes, 120 columns), pinned as a dev dependency. Use `npm run format` (or `npx prettier`, which picks up the pinned version and config), not ad-hoc options. If a commit only reformats, add its hash to `.git-blame-ignore-revs`.

**TypeScript is pinned to 6.0.x** because typescript-eslint does not yet support TypeScript 7. Don't upgrade it until typescript-eslint's peer range allows it.

## Layout

npm workspaces under `packages/`:
- `shared`: API types used by both sides. **Types only.** It ships `.ts` source with no build step, so the server must import it with `import type`. A runtime export would break `node dist/main.js`.
- `server`: Fastify app. `app.ts` builds the app without listening (tests use `app.inject()`). `main.ts` wires up config, the database and the watcher, then listens.
- `web`: React + Vite. In dev, Vite proxies `/api` to the server. In production, the server serves `packages/web/dist` with `@fastify/static`.

Server imports use `.js` extensions (NodeNext). Web imports don't (Bundler resolution).

The app keeps its own data in **`<library>/.stl-wrangler/`**: `library.db` (SQLite) and cached thumbnails. The watcher ignores this folder.

Schema changes: edit `server/src/db/schema.ts`, then run `npm run db:generate` and commit the new SQL in `server/drizzle/`. `openDb()` applies pending migrations on every start. Tests use `openDb(':memory:')`.

## Purpose

STL Wrangler is a **locally running web app** for browsing and organizing a directory of downloaded STL files. Think of it as a local Thingiverse, Thangs, or MyMiniFactory. The user points the app at a directory on disk, and the app works on that directory. The filesystem is the source of truth for files and folders.

Planned features (from README):
- Move files and create directories
- Search by file name
- Tag files (e.g. `#miniature`, `#tool`, `#building`) and filter by tag
- Bulk operations: select many files with checkboxes, then act on them all at once (e.g. move them into a folder)
- 3D viewer for STL files
- Thumbnails for every STL in the directory
- Add new files to the directory (upload)
- Attach photos of real-world prints to a model

## Tech stack

TypeScript end to end, server and frontend in one repo.

| Layer | Choice |
|---|---|
| Server | Node + Fastify (handles file system operations, uploads, and the API) |
| File watching | chokidar |
| Metadata storage | SQLite via `better-sqlite3`, with Drizzle as the ORM |
| File-name search | SQLite FTS5 |
| Frontend | React + Vite |
| 3D | three.js (`STLLoader`) through react-three-fiber |

## Architecture decisions

### Thumbnails are rendered in the browser, not on the server
Do not add server-side 3D rendering (headless GL, OSMesa, puppeteer, etc.). The flow is:
1. The server reports which STLs have no cached thumbnail.
2. The frontend loads each one into an off-screen three.js canvas, ideally in a Web Worker with `OffscreenCanvas`, one at a time so large meshes don't freeze the page.
3. The frontend uploads the rendered PNG to the server.
4. The server caches it at `.stl-wrangler/thumbnails/<hash>.png`. Thumbnails are keyed by content hash, so moving a file never invalidates one.

Thumbnails are therefore only generated while the app is open in a browser. That is intended.

### Files are identified by content hash as well as path
The metadata (tags, print photos, thumbnails) must stay attached to a file when it moves, including moves made outside the app.
- Each file record stores its **content hash** (fast, non-cryptographic: xxhash) and its current **path**.
- A move or rename made through the app updates the path directly.
- A move made outside the app shows up in chokidar as a delete plus an add. `library/sync.ts` handles this. `fileGone` doesn't delete the record; it sets `missingSince`. `fileSeen` at a new path first looks for a *missing* record with the same hash and moves it to the new path, so tags and photos follow the file.
- `fileSeen` skips re-hashing when size and mtime are unchanged. The watcher runs sync tasks one at a time so large files aren't hashed in parallel.
- STLs can be hundreds of MB, so hash them by streaming, never by reading the whole file into memory.

### The filesystem is authoritative for files and folders
SQLite holds only what the filesystem cannot: tags, photo references, hashes, and the search index. Directory structure and file existence always come from disk. Chokidar's initial scan doubles as the startup reconciliation. After that, its events keep the database in sync. Changes always go from disk to database, never the other way round. API paths are library-relative with forward slashes. Turn them into disk paths only through `toAbsolute()` in `library/paths.ts`, which refuses paths outside the library.
