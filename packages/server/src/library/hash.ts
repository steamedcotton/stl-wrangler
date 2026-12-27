import { createReadStream } from 'node:fs';
import xxhash from 'xxhash-wasm';

const hasher = xxhash();

/**
 * xxhash64 of a file's contents, as hex. Streams the file: STLs can be
 * hundreds of MB, so never read one into memory whole.
 */
export async function hashFile(absPath: string): Promise<string> {
  const { create64 } = await hasher;
  const h = create64();
  for await (const chunk of createReadStream(absPath)) {
    h.update(chunk as Buffer);
  }
  return h.digest().toString(16).padStart(16, '0');
}
