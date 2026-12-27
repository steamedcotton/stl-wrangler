import { useEffect, useState } from 'react';

interface State<T> {
  key: string;
  data?: T;
  error?: string;
}

/**
 * Fetches `load()` whenever `key` or `refresh` changes. While refetching the
 * same key (a live update, a bigger page), the previous data stays on screen;
 * data for a different key is never shown.
 */
export function useFetch<T>(key: string, refresh: unknown, load: () => Promise<T>): { data?: T; error?: string } {
  const [state, setState] = useState<State<T>>({ key });

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => !cancelled && setState({ key, data }),
      (err: unknown) => !cancelled && setState({ key, error: String(err) }),
    );
    return () => {
      cancelled = true;
    };
    // `load` is recreated every render; `key` identifies what it loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refresh]);

  return state.key === key ? { data: state.data, error: state.error } : {};
}
