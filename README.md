This project is for solving an issue that I find myself in: I have a bunch of downloaded STLs in a directory, and I'm having difficulties browsing, finding and organizing them.  This is a locally running webapp that you point at a directory and it allows for features like:
- Moving files, creating directories
- Searching by file name
- Tagging files (like #miniature, #tool, #building, etc) and the ability to find files based on tags
- Ability for bulk operations like: checkbox a bunch of files to have them moved into a folder
- Ability to view files in 3D
- Thumbnails for all the stls in the directory
- Ability to put new files into the directory
- Upload images of printed files so that I can see what they look like in real life

Basically, this is a local Thingiverse/Thangs/MyMiniFactory.

## Running it

Requires Node 22.12+.

```sh
npm install
npm run build
npm start -- /path/to/your/stls     # then open http://127.0.0.1:4321
```

For development, run `STL_LIBRARY=/path/to/your/stls npm run dev` and open http://localhost:5173.

The app stores its database and thumbnails in a `.stl-wrangler/` folder inside your STL directory.

### With Docker

```sh
docker build -t stl-wrangler .
docker run -d --init --name stl-wrangler --user "$(id -u):$(id -g)" \
  -v /path/to/your/stls:/library -p 127.0.0.1:4321:4321 stl-wrangler
```

`--user` makes files the app creates belong to you. The app has no login, so anyone who can reach the port can change and delete your STLs: use `-p 4321:4321` only on a network you trust.

## Tech stack

- **Language:** TypeScript (server and frontend, one repo)
- **Server:** Node + Fastify
- **File watching:** chokidar, so changes made outside the app are picked up
- **Metadata:** SQLite (`better-sqlite3` + Drizzle) for tags, print photos, thumbnail index and file hashes
- **Search:** SQLite FTS5 for file-name search
- **Frontend:** React + Vite
- **3D viewer:** three.js (`STLLoader`) via react-three-fiber

### How it works

- **Thumbnails** are rendered in the browser with three.js, then uploaded to the server and cached on disk. This avoids fragile server-side 3D rendering.
- **Tags and photos follow files when they move.** Each file is identified by a content hash (xxhash) as well as its path, so files moved or renamed outside the app keep their metadata.
- **The filesystem is the source of truth.** The database stores only what the filesystem can't (tags, photos, thumbnails, hashes), and is kept in sync with the directory on disk.
