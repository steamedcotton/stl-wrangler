import type { ThumbnailJob } from '@stl-wrangler/shared';
import { api } from '../lib/api';
import type { RenderRequest, RenderResponse } from './render.worker';

/**
 * Renders missing Thumbnails one at a time while the app is open and uploads
 * them. `kick()` whenever the library may have changed; extra kicks while a
 * pass is running just schedule one more pass.
 */
export class Thumbnailer {
  private worker: Worker | null = null;
  private running = false;
  private again = false;
  private stopped = false;
  private nextId = 0;
  private readonly pending = new Map<number, (r: RenderResponse) => void>();
  /** Hashes that failed this session (broken STL, no WebGL): don't retry until reload. */
  private readonly failed = new Set<string>();
  /** Library-relative folder the user is looking at; its STLs go first. */
  focus = '';

  constructor(private readonly log: (msg: string) => void = console.warn) {}

  static supported(): boolean {
    return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
  }

  kick(): void {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    this.worker?.terminate();
    this.worker = null;
    for (const resolve of this.pending.values()) resolve({ id: -1, error: 'stopped' });
    this.pending.clear();
  }

  private async run(): Promise<void> {
    this.running = true;
    try {
      do {
        this.again = false;
        const jobs = (await api.missingThumbnails(this.focus)).filter((j) => !this.failed.has(j.hash));
        for (const job of jobs) {
          if (this.stopped) return;
          // The user may have moved on: re-ask for the queue so the new folder goes first.
          if (this.again) break;
          await this.renderAndUpload(job);
        }
      } while (this.again && !this.stopped);
    } catch (err) {
      this.log(`Thumbnails: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async renderAndUpload(job: ThumbnailJob): Promise<void> {
    const result = await this.render({ id: this.nextId++, url: api.fileContentUrl(job.fileId) });
    if ('error' in result) {
      if (!this.stopped) this.log(`Thumbnail for ${job.hash} failed: ${result.error}`);
      this.failed.add(job.hash);
      return;
    }
    try {
      await api.uploadThumbnail(job.hash, result.png);
    } catch (err) {
      this.log(String(err));
      this.failed.add(job.hash);
    }
  }

  private render(request: RenderRequest): Promise<RenderResponse> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<RenderResponse>) => {
        this.pending.get(e.data.id)?.(e.data);
        this.pending.delete(e.data.id);
      };
      // A crash (e.g. out of memory on a huge mesh) fails the current job and
      // starts a fresh worker for the next one.
      this.worker.onerror = (e) => {
        e.preventDefault();
        this.worker?.terminate();
        this.worker = null;
        for (const resolve of this.pending.values()) resolve({ id: -1, error: e.message || 'worker crashed' });
        this.pending.clear();
      };
    }
    return new Promise((resolve) => {
      this.pending.set(request.id, resolve);
      this.worker!.postMessage(request);
    });
  }
}
