/** The folder containing a library path ('' for the root). */
export const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
/** True if `p` is `folder` or inside it. */
export const isAtOrInside = (p: string, folder: string) => p === folder || p.startsWith(folder + '/');
