/** A file the user picked or dropped, with its path inside whatever they dropped. */
export interface PickedFile {
  /** e.g. `Red Dragon/arms/left.stl` for a dropped folder, or `orc.stl`. */
  path: string;
  file: File;
}

export interface PreparedUpload {
  files: PickedFile[];
  /** Files left out because they aren't STLs. */
  skipped: number;
  /** When everything came from one dropped folder: its name, to offer as the new Model's name. */
  folderName: string | null;
}

const isStl = (p: string) => p.toLowerCase().endsWith('.stl');

/** True if any part of the path starts with '.', as in `._orc.stl` or `.Trashes/x.stl`. */
const isHidden = (p: string) => p.split('/').some((segment) => segment.startsWith('.'));

/** True for photo files a browser can show (by type, or by extension when the type is unknown). */
export function isPhoto(file: { name: string; type: string }): boolean {
  if (file.type !== '') return file.type.startsWith('image/');
  return /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(file.name);
}

/**
 * Keeps only STLs. If they all sit in one top folder (a dropped Model
 * download), strips that folder from the paths and reports its name.
 */
export function prepareUpload(picked: PickedFile[]): PreparedUpload {
  // Hidden files (macOS's `._orc.stl`, `.DS_Store`) are dropped silently: the user never sees them.
  const visible = picked.filter((p) => !isHidden(p.path));
  const stls = visible.filter((p) => isStl(p.path));
  const skipped = visible.length - stls.length;
  const tops = new Set(stls.map((p) => (p.path.includes('/') ? p.path.slice(0, p.path.indexOf('/')) : null)));
  const [top] = tops;
  if (tops.size === 1 && top) {
    return { files: stls.map((p) => ({ ...p, path: p.path.slice(top.length + 1) })), skipped, folderName: top };
  }
  return { files: stls, skipped, folderName: null };
}

// DataTransfer entries (drag and drop). Folders are read recursively.

async function readEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  // readEntries returns results in batches; an empty batch means done.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function walk(entry: FileSystemEntry, prefix: string, out: PickedFile[]): Promise<void> {
  const here = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
  if (entry.name.startsWith('.')) return;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    out.push({ path: here, file });
  } else if (entry.isDirectory) {
    for (const child of await readEntries(entry as FileSystemDirectoryEntry)) await walk(child, here, out);
  }
}

export async function filesFromDrop(data: DataTransfer): Promise<PickedFile[]> {
  // Entries must be taken synchronously, before the event handler returns.
  const entries = [...data.items]
    .map((item) => item.webkitGetAsEntry())
    .filter((e): e is FileSystemEntry => e !== null);
  const out: PickedFile[] = [];
  for (const entry of entries) await walk(entry, '', out);
  return out;
}

export function filesFromInput(list: FileList): PickedFile[] {
  return [...list].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}
