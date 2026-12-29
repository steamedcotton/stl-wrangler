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
  /** Null until a Thumbnail exists. Changes when the Thumbnail is replaced. */
  thumbnailUrl: string | null;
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

/** A Model Set, a Model or a Standalone STL, as shown on a card. */
export interface ItemSummary {
  /** The Item's id. */
  id: number;
  kind: 'set' | 'model' | 'stl';
  /** Set when kind is 'model' or 'set' (a Set's id comes from the same sequence). */
  modelId: number | null;
  /** Set when kind is 'stl'. */
  fileId: number | null;
  /** Folder name for a Model, file name for an STL. */
  name: string;
  /** Library-relative path of the Model's folder or the STL. */
  path: string;
  /** Total bytes: all present Parts for a Model, all STLs inside for a Set. */
  size: number;
  /** Present Parts for a Model; STLs inside for a Set; 1 for an STL. */
  partCount: number;
  /** For a Set: the Models inside it. 0 otherwise. */
  modelCount: number;
  /** The Model Set this Model or STL is in, if any. */
  inSet: { id: number; name: string; path: string } | null;
  tags: string[];
  /** Null until there is something to show (e.g. the Thumbnail isn't rendered yet). */
  coverUrl: string | null;
}

/** A plain folder (not a Model) inside the folder being listed. */
export interface FolderSummary {
  name: string;
  path: string;
  /** STLs anywhere under this folder. */
  stlCount: number;
  /** The chosen folder image, else the first image in it or one level down; null if none. */
  coverUrl: string | null;
}

export interface FolderListing {
  /** Library-relative; '' is the library root. */
  path: string;
  /**
   * Set when `path` is a Model's folder or inside one. Models are browsed on
   * their own page, so the listing is then empty.
   */
  modelId: number | null;
  /** Set when `path` is a Model Set's own folder: its page shows the Set's header. */
  setId: number | null;
  /** That Set's Item id, which its Print Photos attach to. */
  setItemId: number | null;
  /** The Model Set this folder is somewhere inside, if any. Null for the Set's own folder. */
  inSet: { id: number; name: string; path: string } | null;
  folders: FolderSummary[];
  items: ItemSummary[];
  /** Images directly in this folder. */
  images: FolderImage[];
  /** Images this folder's card can use as its Cover: in it, or one level down. */
  coverImages: FolderImage[];
  /** The image chosen as this folder's Cover (library path), if it still exists. */
  cover: string | null;
}

/** PUT /api/folders/cover. `image` is a library path; null goes back to the default. */
export interface SetFolderCoverRequest {
  path: string;
  image: string | null;
}

/** An STL inside a Model. */
export interface Part extends LibraryFile {
  /** Path relative to the Model's folder, e.g. `arms/left.stl`. */
  partPath: string;
}

/** An image file found in a Model's folder (for example a designer's render). */
export interface FolderImage {
  name: string;
  path: string;
  url: string;
}

/** A picture of a real-world print, attached to an Item. */
export interface PrintPhoto {
  id: number;
  /** The photo as uploaded. */
  url: string;
  /** A smaller copy for grids; the same as `url` if there is none. */
  previewUrl: string;
  originalName: string | null;
  /** Upload time, ms since the epoch. */
  createdAt: number;
}

/**
 * A Cover the user chose. `part` is for Models only, `model` (a Model inside,
 * shown by its Cover) for Model Sets only. `image` is an image in a Model's or
 * Set's folder, or in a Standalone STL's own folder; `path` is library-relative.
 */
export type CoverChoice =
  | { kind: 'photo'; photoId: number }
  | { kind: 'part'; fileId: number }
  | { kind: 'image'; path: string }
  | { kind: 'model'; modelId: number };

export interface ModelDetail {
  item: ItemSummary;
  parts: Part[];
  images: FolderImage[];
  photos: PrintPhoto[];
  /** The chosen Cover, or null for the default (first folder image, else the largest Part's Thumbnail). */
  cover: CoverChoice | null;
}

/** A Model inside a Set, as offered for the Set's Cover. */
export interface SetModel {
  modelId: number;
  name: string;
  /** Path inside the Set's folder. */
  setPath: string;
  coverUrl: string | null;
}

/** A folder inside a Set suggested for marking as a Model. */
export interface ModelSuggestion {
  path: string;
  /** STLs anywhere under it. */
  stlCount: number;
}

export interface SetDetail {
  item: ItemSummary;
  photos: PrintPhoto[];
  /** Images anywhere in the Set (a few levels deep), which it can use as its Cover. */
  images: FolderImage[];
  models: SetModel[];
  /** STLs in the Set that aren't Parts of a Model. */
  looseStlCount: number;
  /** Folders with loose STLs that look like Models: the shallowest folders with STLs directly in them. */
  suggestions: ModelSuggestion[];
  /** The chosen Cover, or null for the default (first image two levels deep, else the largest STL's Thumbnail). */
  cover: CoverChoice | null;
}

export interface StlDetail {
  item: ItemSummary;
  file: LibraryFile;
  photos: PrintPhoto[];
  /** Images in the STL's folder, which it can use as its Cover. */
  images: FolderImage[];
  /**
   * The chosen Cover (a Print Photo or an image in its folder), or null for
   * the default: an image with the same name, else the Thumbnail.
   */
  cover: CoverChoice | null;
}

/** PUT /api/items/:id/cover. Null goes back to the default Cover. */
export interface SetCoverRequest {
  cover: CoverChoice | null;
}

/** An STL whose Thumbnail hasn't been rendered. One per distinct hash. */
export interface ThumbnailJob {
  hash: string;
  /** Any present file with this hash; fetch its contents to render. */
  fileId: number;
}

/** Pushed to the browser over `GET /api/events` (server-sent events). */
export type LibraryEvent = { type: 'changed' } | { type: 'thumbnail'; hash: string };

/** An Item found by a search, with the Parts whose names matched. */
export interface SearchResult extends ItemSummary {
  /** Paths inside the Model of Parts that matched a word, e.g. `arms/left.stl`. Empty for STLs. */
  matchedParts: string[];
}

/** `GET /api/items?q=`: every Item when `q` is empty, else the Items that match. */
export interface SearchResponse {
  query: string;
  /** Matches in all, of which `items` is one page. */
  total: number;
  items: SearchResult[];
}

// Organize: every request takes `preview`. A preview runs the same checks
// (a broken rule is a 400 with `error`), changes nothing, and returns the
// warnings to show the user before they confirm.

export interface OperationResult {
  warnings: string[];
}

export interface CreateFolderRequest {
  /** '' for the library root. */
  parent: string;
  name: string;
}
export interface CreateFolderResult {
  path: string;
}

export interface MoveRequest {
  /** Library paths of STLs and folders (including Model folders). */
  paths: string[];
  /** Folder to move them into. */
  to: string;
  preview?: boolean;
}

export interface RenameRequest {
  path: string;
  /** New name only, not a path. STLs must keep the .stl extension. */
  name: string;
  preview?: boolean;
}

export interface MarkModelsRequest {
  folders: string[];
  preview?: boolean;
}

export interface MarkSetRequest {
  folder: string;
  preview?: boolean;
}

export interface UnmarkModelRequest {
  preview?: boolean;
}

export interface TagCount {
  /** Without the leading '#'. */
  name: string;
  /** Present Items that have it. */
  count: number;
}

export interface TagItemsRequest {
  /** Item ids (ItemSummary.id). */
  items: number[];
  add?: string[];
  remove?: string[];
}

export interface TagItemsResult {
  items: { id: number; tags: string[] }[];
}

// Uploads happen in two steps. POST /api/uploads?folder= (multipart: a
// `paths` field with a JSON array of relative paths, then one file part per
// path) stages the files and reports Duplicates and name clashes. Then
// POST /api/uploads/:id/commit adds them, or DELETE /api/uploads/:id
// discards them. Staged uploads expire after an hour.

export interface StagedFile {
  index: number;
  /** Path as given, relative to the destination folder (e.g. `arms/left.stl`). */
  path: string;
  size: number;
  /** Why it can't be added (not an STL, unusable name). Rejected files are never added. */
  rejected: string | null;
  /** Present files in the library with the same contents. */
  duplicates: string[];
  /** Earlier files in this upload with the same contents (paths as given). */
  duplicatesInUpload: string[];
  /** If the name is taken in the destination folder: what it will be saved as instead. */
  renamedTo: string | null;
}

export interface StagedUpload {
  id: string;
  /** Destination folder ('' is the library root). */
  folder: string;
  files: StagedFile[];
}

export interface CommitUploadRequest {
  /** Indexes of staged files to leave out. */
  skip?: number[];
  /** Create a folder with this name in the destination, put the files in it, and mark it as a Model. */
  newModel?: string;
}

export interface CommitUploadResult {
  /** Where the files went (the new Model's folder, if one was made). */
  folder: string;
  /** Library paths of the added files. */
  paths: string[];
  modelId: number | null;
}

/** Something in the Trash. */
export interface TrashEntry {
  id: number;
  /** `folder` is a plain folder, with whatever STLs, Models and other files it held. */
  kind: 'set' | 'model' | 'stl' | 'part' | 'folder';
  name: string;
  /** Where it was, library-relative. */
  originalPath: string;
  /** For a Part: the name of its Model. */
  modelName: string | null;
  /** When it was deleted, ms since the epoch. */
  trashedAt: number;
  /** Bytes of STLs in it. */
  size: number;
  stlCount: number;
  coverUrl: string | null;
}

/** POST /api/trash: library paths of Models, Standalone STLs or Parts. */
export interface TrashRequest {
  paths: string[];
  preview?: boolean;
}

/** POST /api/trash/:id/restore. */
export interface RestoreResult {
  /** Where it went back to. */
  path: string;
  warnings: string[];
}

/** What Clean-up deletes for good (GET: what it would; POST: what it did). */
export interface CleanupSummary {
  trashEntries: number;
  trashBytes: number;
  /** STLs Missing for longer than `missingDays`. */
  missingStls: number;
  missingModels: number;
  missingDays: number;
}
