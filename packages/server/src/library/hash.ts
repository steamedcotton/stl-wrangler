import { createReadStream } from 'node:fs';
import xxhash from 'xxhash-wasm';

const hasher = xxhash();

/** An incremental xxhash64: feed it chunks, then read the hex digest. */
export async function createHasher(): Promise<{ update(chunk: Uint8Array): void; digest(): string }> {
  const { create64 } = await hasher;
  const h = create64();
  return {
    update: (chunk) => {
      h.update(chunk);
    },
    digest: () => h.digest().toString(16).padStart(16, '0'),
  };
}

/**
 * xxhash64 of a file's contents, as hex. Streams the file: STLs can be
 * hundreds of MB, so never read one into memory whole.
 */
export async function hashFile(absPath: string): Promise<string> {
  const h = await createHasher();
  for await (const chunk of createReadStream(absPath)) {
    h.update(chunk as Buffer);
  }
  return h.digest();
}
