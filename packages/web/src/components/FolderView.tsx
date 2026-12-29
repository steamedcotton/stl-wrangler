import type { ItemSummary } from '@stl-wrangler/shared';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { folderCoverCandidates } from '../lib/covers';
import { replaceRoute } from '../lib/route';
import { useSelection } from '../lib/selection';
import { useFetch } from '../lib/useFetch';
import { useThumbnailFocus } from '../thumbnails/focus';
import { Breadcrumbs } from './Breadcrumbs';
import { CoverPicker } from './CoverPicker';
import { FolderImages } from './FolderImages';
import { FolderCard, ItemCard } from './ItemCard';
import { Selectable } from './Selectable';
import { SetFrame } from './SetFrame';
import { useUploader } from './Uploader';
import { useActions } from './useActions';
import { usePhotoAdder } from './usePhotoAdder';

interface Entry {
  path: string;
  name: string;
  kind: 'folder' | 'set' | 'model' | 'stl';
  modelId: number | null;
  /** Set for Models and STLs; folders aren't Items. */
  item?: ItemSummary;
}

export function FolderView({ path, version }: { path: string; version: number }) {
  const { data, error } = useFetch(`folder:${path}`, version, () => api.listFolder(path));
  const actions = useActions();
  const [choosingCover, setChoosingCover] = useState(false);
  // Dropping only images on a Model Set's page adds Print Photos to the Set.
  const setItemId = data?.setItemId ?? undefined;
  const photoAdder = usePhotoAdder(setItemId);
  const uploader = useUploader(path, {
    allowNewModel: true,
    onImages: setItemId === undefined ? undefined : photoAdder.add,
  });
  useThumbnailFocus(path);

  // A Model's folder (or one inside it) is shown on the Model's page.
  const modelId = data?.modelId ?? null;
  useEffect(() => {
    if (modelId !== null) replaceRoute({ view: 'model', id: modelId, partId: null });
  }, [modelId]);

  const entries: Entry[] = [
    ...(data?.folders ?? []).map((f) => ({ path: f.path, name: f.name, kind: 'folder' as const, modelId: null })),
    ...(data?.items ?? []).map((i) => ({ path: i.path, name: i.name, kind: i.kind, modelId: i.modelId, item: i })),
  ];
  const selection = useSelection(
    path,
    entries.map((e) => e.path),
  );
  const chosen = entries.filter((e) => selection.isSelected(e.path));
  const selecting = chosen.length > 0;

  const { clear } = selection;
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      // Escape inside a dialog belongs to the dialog.
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, clear]);

  const done = (changed: boolean) => changed && selection.clear();
  const only = chosen.length === 1 ? chosen[0] : undefined;
  const allFolders = selecting && chosen.every((e) => e.kind === 'folder');
  const chosenItems = chosen.flatMap((e) => (e.item ? [e.item] : []));
  const allItems = selecting && chosenItems.length === chosen.length;
  const setId = data?.setId ?? null;
  // Sets don't nest, so nothing in a Set is offered as one. The server checks the rest.
  const inSet = data != null && data.inSet !== null;
  const holdsSet = data?.items.some((i) => i.kind === 'set') ?? false;

  const body = (
    <>
      <div className="toolbar">
        <button type="button" onClick={() => void actions.newFolder(path)}>
          New folder
        </button>
        {uploader.buttons}
        {path !== '' && (
          <button
            type="button"
            onClick={() =>
              void actions.rename(path).then((to) => {
                // Stay on the folder under its new name.
                if (to !== null) replaceRoute({ view: 'folder', path: to });
              })
            }
          >
            Rename folder
          </button>
        )}
        {path !== '' && data && setId === null && (
          <button type="button" onClick={() => void actions.markModels([path])}>
            Mark this folder as a Model
          </button>
        )}
        {path !== '' && data && setId === null && !inSet && !holdsSet && (
          <button type="button" onClick={() => void actions.markSet(path)}>
            Mark this folder as a Model Set
          </button>
        )}
        {path !== '' && setId === null && data && data.coverImages.length > 0 && (
          <button type="button" onClick={() => setChoosingCover(true)}>
            Choose cover…
          </button>
        )}
        {entries.length > 0 && !selecting && (
          <button type="button" onClick={selection.selectAll}>
            Select all
          </button>
        )}
      </div>

      {selecting && (
        <div className="action-bar" role="toolbar" aria-label="Selection">
          <span>{chosen.length} selected</span>
          {allItems && (
            <button type="button" onClick={() => void actions.editTags(chosenItems).then(done)}>
              Tag…
            </button>
          )}
          <button type="button" onClick={() => void actions.deleteToTrash(chosen.map((e) => e.path)).then(done)}>
            Move to Trash…
          </button>
          <button type="button" onClick={() => void actions.moveTo(chosen.map((e) => e.path)).then(done)}>
            Move to…
          </button>
          {only && (
            <button type="button" onClick={() => void actions.rename(only.path).then((to) => done(to !== null))}>
              Rename
            </button>
          )}
          {allFolders && (
            <button type="button" onClick={() => void actions.markModels(chosen.map((e) => e.path)).then(done)}>
              {chosen.length === 1 ? 'Mark as Model' : 'Mark as Models'}
            </button>
          )}
          {only?.kind === 'folder' && !inSet && setId === null && (
            <button type="button" onClick={() => void actions.markSet(only.path).then(done)}>
              Mark as Model Set
            </button>
          )}
          {only?.kind === 'set' && (
            <button type="button" onClick={() => void actions.unmarkSet(only.modelId!, only.name).then(done)}>
              Unmark Model Set
            </button>
          )}
          {only?.kind === 'model' && (
            <button type="button" onClick={() => void actions.unmarkModel(only.modelId!, only.name).then(done)}>
              Unmark Model
            </button>
          )}
          <button type="button" className="link" onClick={selection.clear}>
            Clear
          </button>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {data && entries.length === 0 && data.modelId === null && <p className="empty">This folder has no STLs.</p>}
      {data && data.folders.length > 0 && (
        <div className="folders">
          {data.folders.map((f) => (
            <Selectable
              key={f.path}
              label={f.name}
              selected={selection.isSelected(f.path)}
              selecting={selecting}
              onClick={(shift) => selection.click(f.path, shift)}
            >
              <FolderCard folder={f} />
            </Selectable>
          ))}
        </div>
      )}
      {data && data.items.length > 0 && (
        <div className="grid">
          {data.items.map((item) => (
            <Selectable
              key={item.id}
              label={item.name}
              selected={selection.isSelected(item.path)}
              selecting={selecting}
              onClick={(shift) => selection.click(item.path, shift)}
            >
              <ItemCard item={item} />
            </Selectable>
          ))}
        </div>
      )}
      {data && data.images.length > 0 && (
        <section>
          <h3 className="section-title">Images</h3>
          <FolderImages
            className="folder-images"
            images={data.images}
            // A Set's Cover is chosen in its header; the library root has no card, so no Cover.
            cover={path === '' || setId !== null ? undefined : data.cover}
            setCover={path === '' || setId !== null ? undefined : (img) => api.setFolderCover(path, img.path)}
          />
        </section>
      )}
      {choosingCover && data && (
        <CoverPicker
          current={data.cover}
          candidates={folderCoverCandidates(path, data.coverImages)}
          save={(image) => api.setFolderCover(path, image)}
          defaultHint="First image"
          onClose={() => setChoosingCover(false)}
        />
      )}
    </>
  );

  return (
    <section className="page">
      {uploader.ui}
      <Breadcrumbs folder={path} />
      {setId === null ? (
        body
      ) : (
        <SetFrame setId={setId} version={version} photoAdder={photoAdder}>
          {body}
        </SetFrame>
      )}
    </section>
  );
}
