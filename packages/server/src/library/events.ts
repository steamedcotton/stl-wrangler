import type { LibraryEvent } from '@stl-wrangler/shared';
import { EventEmitter } from 'node:events';

/** Tells open browser tabs that the library changed. See `routes/events.ts`. */
export class LibraryEvents {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  emit(event: LibraryEvent): void {
    this.emitter.emit('event', event);
  }

  /** Returns a function that removes the listener. */
  on(listener: (event: LibraryEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}
