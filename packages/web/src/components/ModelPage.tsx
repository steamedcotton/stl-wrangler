import type { Part } from '@stl-wrangler/shared';
import { api } from '../lib/api';
import { parentOf } from '../lib/paths';
import { formatBytes } from '../lib/format';
import { TagList } from './TagList';
import { replaceRoute, routeHref } from '../lib/route';
import { useFetch } from '../lib/useFetch';
import { useThumbnailFocus } from '../thumbnails/focus';
import { Breadcrumbs } from './Breadcrumbs';
import { StlViewer } from './StlViewer';
import { useState } from 'react';
import { coverCandidates } from '../lib/covers';
import { CoverPicker } from './CoverPicker';
import { FolderImages } from './FolderImages';
import { Prints } from './Prints';
import { useUploader } from './Uploader';
import { usePhotoAdder } from './usePhotoAdder';
import { useActions } from './useActions';

/** The Part shown in the viewer when none is picked: the largest. */
function defaultPart(parts: Part[]): Part | undefined {
  return [...parts].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path))[0];
}

export function ModelPage({ id, partId, version }: { id: number; partId: number | null; version: number }) {
  const { data, error } = useFetch(`model:${id}`, version, () => api.model(id));
  const actions = useActions();
  const [choosingCover, setChoosingCover] = useState(false);
  const photoAdder = usePhotoAdder(data?.item.id);
  // STLs added here become Parts of this Model; photos become Print Photos.
  const uploader = useUploader(data?.item.path ?? '', {
    allowNewModel: false,
    enabled: data !== undefined,
    onImages: photoAdder.add,
  });
  useThumbnailFocus(data?.item.path);

  if (error) return <p className="error page">{error}</p>;
  if (!data) return null;
  const { item, parts, images, photos, cover } = data;
  const selected = parts.find((p) => p.id === partId) ?? defaultPart(parts);

  return (
    <section className="page">
      {uploader.ui}
      <Breadcrumbs folder={parentOf(item.path)} current={item.name} />
      <header className="detail-header">
        <h2>{item.name}</h2>
        <span className="card-meta">
          {item.partCount} {item.partCount === 1 ? 'part' : 'parts'} · {formatBytes(item.size)}
        </span>
        <TagList tags={item.tags} links />
        <div className="toolbar inline">
          <button type="button" onClick={() => void actions.editTags([item])}>
            Edit tags
          </button>
          <button type="button" onClick={() => setChoosingCover(true)}>
            Choose cover…
          </button>
          <button type="button" onClick={() => void actions.rename(item.path)}>
            Rename
          </button>
          <button type="button" onClick={() => void actions.moveTo([item.path])}>
            Move to…
          </button>
          {uploader.buttons}
          <button
            type="button"
            onClick={() =>
              void actions.unmarkModel(id, item.name).then((ok) => {
                if (ok) replaceRoute({ view: 'folder', path: item.path });
              })
            }
          >
            Unmark Model
          </button>
          <button
            type="button"
            onClick={() =>
              void actions.deleteToTrash([item.path]).then((ok) => {
                if (ok) replaceRoute({ view: 'folder', path: parentOf(item.path) });
              })
            }
          >
            Move to Trash…
          </button>
        </div>
      </header>
      <div className="detail">
        <div className="viewer">
          {selected ? (
            <StlViewer
              key={selected.id}
              url={api.fileContentUrl(selected.id)}
              thumbnail={
                selected.hash === null
                  ? undefined
                  : {
                      exists: selected.thumbnailUrl !== null,
                      // The Model's card shows this Part only if it's the Cover, so a snapshot makes it the Cover.
                      save: async (png) => {
                        await api.uploadThumbnail(selected.hash!, png);
                        await api.setCover(item.id, { kind: 'part', fileId: selected.id });
                      },
                      reset: () => api.deleteThumbnail(selected.hash!),
                    }
              }
            />
          ) : (
            <p>No STLs on disk.</p>
          )}
        </div>
        <aside className="side">
          <h3>Parts</h3>
          <ul className="parts">
            {parts.map((p) => (
              <li key={p.id}>
                <a
                  href={routeHref({ view: 'model', id, partId: p.id })}
                  className={p.id === selected?.id ? 'active' : undefined}
                >
                  <span className="part-thumb">
                    {p.thumbnailUrl && <img src={p.thumbnailUrl} alt="" loading="lazy" />}
                  </span>
                  <span className="part-name" title={p.partPath}>
                    {p.partPath}
                  </span>
                  <small>{formatBytes(p.size)}</small>
                </a>
              </li>
            ))}
          </ul>
          {selected && parts.length > 1 && (
            <button
              type="button"
              className="link"
              onClick={() =>
                void actions.deleteToTrash([selected.path]).then((ok) => {
                  if (ok) replaceRoute({ view: 'model', id, partId: null });
                })
              }
            >
              Move {selected.partPath} to Trash…
            </button>
          )}
          {images.length > 0 && (
            <>
              <h3>Images</h3>
              <FolderImages
                images={images}
                cover={cover?.kind === 'image' ? cover.path : null}
                setCover={(img) => api.setCover(item.id, { kind: 'image', path: img.path })}
              />
            </>
          )}
        </aside>
      </div>
      <Prints itemId={item.id} photos={photos} cover={cover} adder={photoAdder} />
      {choosingCover && (
        <CoverPicker
          current={cover}
          save={(choice) => api.setCover(item.id, choice)}
          candidates={coverCandidates(photos, images, parts)}
          defaultHint="The first image in the folder, else the largest Part"
          onClose={() => setChoosingCover(false)}
        />
      )}
    </section>
  );
}
