import type { LibraryEvent } from '@stl-wrangler/shared';
import { useEffect, useRef } from 'react';

/** Bursts of events (many Thumbnails finishing) trigger one refetch. */
const DEBOUNCE_MS = 300;

/**
 * Calls `onChange` (debounced) when the server reports a change to the
 * library. EventSource reconnects by itself; a reconnect also counts as a
 * change, since events may have been missed while disconnected.
 */
export function useLibraryEvents(onChange: () => void): void {
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => callback.current(), DEBOUNCE_MS);
    };
    const source = new EventSource('/api/events');
    let opened = false;
    source.onopen = () => {
      if (opened) fire();
      opened = true;
    };
    source.onmessage = (e: MessageEvent<string>) => {
      const event = JSON.parse(e.data) as LibraryEvent;
      if (event.type === 'changed' || event.type === 'thumbnail') fire();
    };
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, []);
}
