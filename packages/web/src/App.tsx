import { useCallback, useEffect, useRef, useState } from 'react';
import { DialogsProvider } from './components/Dialogs';
import { FolderView } from './components/FolderView';
import { ItemsView } from './components/ItemsView';
import { TrashView } from './components/TrashView';
import { ModelPage } from './components/ModelPage';
import { SearchBox } from './components/SearchBox';
import { StlPage } from './components/StlPage';
import { Refresh } from './lib/refresh';
import { routeHref, useRoute } from './lib/route';
import { useLibraryEvents } from './lib/useLibraryEvents';
import { ThumbnailFocus } from './thumbnails/focus';
import { Thumbnailer } from './thumbnails/thumbnailer';

export function App() {
  const route = useRoute();
  // Bumped on every change (live update or the user's own); views refetch when it changes.
  const [version, setVersion] = useState(0);
  const thumbnailer = useRef<Thumbnailer | null>(null);

  useEffect(() => {
    if (!Thumbnailer.supported()) {
      console.warn('This browser has no OffscreenCanvas in workers, so Thumbnails cannot be rendered.');
      return;
    }
    const t = new Thumbnailer();
    thumbnailer.current = t;
    t.kick();
    return () => t.stop();
  }, []);

  const refresh = useCallback(() => {
    setVersion((v) => v + 1);
    thumbnailer.current?.kick();
  }, []);
  useLibraryEvents(refresh);

  const setFocus = useCallback((folder: string) => {
    const t = thumbnailer.current;
    if (t && t.focus !== folder) {
      t.focus = folder;
      t.kick();
    }
  }, []);

  return (
    <ThumbnailFocus value={setFocus}>
      <Refresh value={refresh}>
        <DialogsProvider>
          <div className="app">
            <header className="topbar">
              <a className="brand" href={routeHref({ view: 'folder', path: '' })}>
                STL Wrangler
              </a>
              <SearchBox route={route} />
              <a className="nav-link" href={routeHref({ view: 'items', query: '' })}>
                All Items
              </a>
              <a className="nav-link" href={routeHref({ view: 'trash' })}>
                Trash
              </a>
            </header>
            <main>
              {route.view === 'folder' && <FolderView path={route.path} version={version} />}
              {route.view === 'model' && <ModelPage id={route.id} partId={route.partId} version={version} />}
              {route.view === 'stl' && <StlPage id={route.id} version={version} />}
              {route.view === 'items' && <ItemsView query={route.query} version={version} />}
              {route.view === 'trash' && <TrashView version={version} />}
            </main>
          </div>
        </DialogsProvider>
      </Refresh>
    </ThumbnailFocus>
  );
}
