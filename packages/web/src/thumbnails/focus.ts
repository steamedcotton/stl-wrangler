import { createContext, useContext, useEffect } from 'react';

/** Lets a view tell the Thumbnailer which folder the user is looking at. */
export const ThumbnailFocus = createContext<(folder: string) => void>(() => {});

export function useThumbnailFocus(folder: string | undefined): void {
  const setFocus = useContext(ThumbnailFocus);
  useEffect(() => {
    if (folder !== undefined) setFocus(folder);
  }, [folder, setFocus]);
}
