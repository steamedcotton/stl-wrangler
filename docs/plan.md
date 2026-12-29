# Implementation plan

Vocabulary is defined in [GLOSSARY.md](../GLOSSARY.md). Key decisions are in [docs/adr/](./adr/).

## Domain rules (agreed)

- **Scope:** only `.stl` files are STLs. `.zip` files are never unpacked. Images in a Model folder are only possible Covers.
- **Models:** a folder is a Model only when the user marks it (ADR 0001). Every STL anywhere under it is a Part. Models never nest: you can't mark a folder inside a Model, or a folder that contains one.
- **Model Sets:** a folder is a Model Set only when the user marks it. It may hold Models and STLs at any depth, but never sits inside a Model or another Model Set.
  - What's in a Set follows from paths; nothing is recorded on the Models or STLs inside. A Set's tags and Print Photos are its own and don't pass to them.
  - The Set's page is its folder with a header. It suggests folders to mark as Models: the shallowest ones with loose STLs directly in them. Nothing is marked without the user choosing it.
  - Unmarking deletes the Set's own tags, Print Photos and chosen Cover, and you're told first. The Models and STLs inside are untouched.
- **Items:** an Item is a Model Set, a Model or a Standalone STL. Tags and Print Photos attach to Items, never to Parts.
- **Crossing a Model boundary:**
  - A Standalone STL that becomes a Part merges its tags and photos into the Model. In the app, you're warned first.
  - A Part that becomes Standalone starts with no tags.
  - Both rules also apply to moves made outside the app.
- **Mark and unmark:**
  - Marking a folder as a Model gives the Model the union of its STLs' tags and photos.
  - Unmarking copies the Model's tags to each STL. Print Photos and a custom Cover go to the largest STL. Nothing is lost, and you're told first.
- **Duplicates:** each copy is its own STL. A Duplicates view lists them, and uploads warn about them.
- **Trash:**
  - Deleting in the app moves the Item or Part to `.stl-wrangler/trash/` (ADR 0002).
  - Restore returns it to its original path, adding a ` (restored)` suffix if that path is taken.
  - Clean-up asks for confirmation, shows the total size, deletes the trash for good, and forgets STLs that have been Missing for more than 30 days.
- **Missing:** records are kept so that moves made outside the app re-link. If several Missing records have the same hash, the most recently Missing one is re-linked. A Model re-links when all of its Parts reappear under one new folder. A Model Set re-links to the folder implied by the first of its STLs to reappear in the same position.
- **Covers:** the first image in the Model folder, else the Thumbnail of its largest Part. "Set as cover" accepts any Part Thumbnail, folder image or Print Photo. A Model Set defaults to the first image up to two levels down, else its largest STL's Thumbnail, and can also use the Cover of one of its Models.
- **Tags:** flat and lowercase: letters (any script), digits and `-`. What the user types is normalized (`#Dungeons & Dragons` → `dungeons-dragons`). A tag is created the first time it's used and disappears when no Item uses it.
- **Search:** plain words match Model Set, Model, Standalone STL and Part names. A Part match shows its Model with "matched: …". `#tag` terms filter by tag, and the two can be combined.
- **Views:** the folder view is home. Search and tag filters show results in the All Items view. A Model page shows its Parts, folder images and Print Photos.
- **Uploads:** drop `.stl` files into the current folder, or use "Upload as new Model" (files plus a name).

## Milestones

### 0. Domain foundation (server only) ✅
- Schema: `models` (folder path, missingSince), `items` (a Model or a Standalone STL), and tags and photos moved from files to items. Files get a nullable `modelId`. The cover columns wait for Milestone 6, and the trash table for Milestone 7, so each is designed alongside its behavior.
- Make `library/sync.ts` follow the boundary-crossing rules and Model re-linking. Make re-linking pick the most recently Missing record.
- Detect Duplicates with a query grouped by hash.
- Tests for every rule above, using `openDb(':memory:')` and `app.inject()`.

### 1. Browse ✅
- API to list a folder: subfolders plus the Items in it. Endpoints for a Model's details.
- Thumbnail pipeline:
  - The server lists the hashes that have no Thumbnail.
  - A Web Worker with `OffscreenCanvas` renders one STL at a time.
  - The worker uploads the PNG to `.stl-wrangler/thumbnails/<hash>.png`.
- Choose Covers.
- Push live updates from the watcher to the browser with server-sent events.
- UI: folder view with an Item grid, breadcrumbs, a Model page, and the existing 3D viewer.

### 2. Find ✅
- FTS5 index over STL and Model names, kept up to date by sync.
- Search box, the All Items view, and "matched: Part" hints.

### 3. Organize ✅
- Move, rename and mkdir through the app. These write to disk first and then update records directly.
- Mark and unmark Model, with the warnings.
- Checkbox multi-select, bulk move and bulk mark.

### 4. Tag ✅
- Add and remove tags on one Item or many. Autocomplete from existing tags.
- `#tag` filters in search.

### 5. Ingest ✅
- Upload by drag and drop into the current folder, plus "Upload as new Model". Duplicate warnings.
- Done as stage, then commit: files go to `.stl-wrangler/staging/` (hashed while streaming), the user reviews Duplicates and renames (`orc (2).stl`, never overwrite), then they are renamed into place. A dropped folder keeps its subfolders and offers its name for the new Model. Staged uploads expire after an hour and are cleared on start.

### 6. Prints ✅
- Upload Print Photos into `.stl-wrangler/photos/`. Model page gallery. Set as cover.
- Done: Prints gallery and photo viewer on Model and STL pages; dropping only images on those pages adds Print Photos. The browser renders an 800px preview per photo (no server-side resizing, as with Thumbnails). "Choose cover…" offers Print Photos, folder images and Part Thumbnails; a choice that stops applying (Part moved out, image deleted) is ignored rather than forgotten. HEIC is refused with a hint to export JPEG.

### 7. Trash ✅
- Trash and restore for Items and Parts. A Trash view. Clean-up with the Missing purge.
- Done: "Delete…" on Model and STL pages, for a Model's Part, and for selections in the folder and All Items views. Trashed records point at `.stl-wrangler/trash/<id>/` and are never re-linked. A Part goes back into its Model's folder even if the Model moved, and restoring a Part whose Model is also in the Trash restores the Model first. A Model isn't restored inside another Model.
