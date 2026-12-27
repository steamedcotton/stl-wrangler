import { createContext, useContext } from 'react';

/** Refetches what's on screen, e.g. right after the user changed something. */
export const Refresh = createContext<() => void>(() => {});
export const useRefresh = () => useContext(Refresh);
