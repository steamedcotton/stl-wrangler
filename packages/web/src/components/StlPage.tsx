import { api } from '../lib/api';
import { parentOf } from '../lib/paths';
import { formatBytes } from '../lib/format';
import { TagList } from './TagList';
import { replaceRoute } from '../lib/route';
import { useFetch } from '../lib/useFetch';
import { Breadcrumbs } from './Breadcrumbs';
import { StlViewer } from './StlViewer';
import { useState } from 'react';
import { coverCandidates } from '../lib/covers';
import { isPhoto } from '../lib/picked';
import { useFileDrop } from '../lib/useFileDrop';
import { CoverPicker } from './CoverPicker';
import { FolderImages } from './FolderImages';
import { Prints } from './Prints';
import { useActions } from './useActions';
import { usePhotoAdder } from './usePhotoAdder';

export function StlPage({ id, version }: { id: number; version: number }) {
  const { data, error } = useFetch(`stl:${id}`, version, () => api.stl(id));
  const actions = useActions();
  const [choosingCover, setChoosingCover] = useState(false);
  const photoAdder = usePhotoAdder(data?.item.id);
  // Photos dropped on the page become Print Photos.
  const dragging = useFileDrop(
    (picked) => photoAdder.add(picked.filter((p) => isPhoto(p.file)).map((p) => p.file)),
    data !== undefined,
  );

  if (error) return <p className="error page">{error}</p>;
  if (!data) return null;
  const { item, photos, images, cover } = data;
  const canChoose = photos.length > 0 || images.length > 0;

  return (
    <section className="page">
      {dragging && (
        <div className="drop-overlay" aria-hidden>
          <p>Drop photos of your prints to add them</p>
        </div>
      )}
      <Breadcrumbs folder={parentOf(item.path)} current={item.name} />
      <header className="detail-header">
        <h2>{item.name}</h2>
        <span className="card-meta">{formatBytes(item.size)}</span>
        <TagList tags={item.tags} links />
        <div className="toolbar inline">
          <button type="button" onClick={() => void actions.editTags([item])}>
            Edit tags
          </button>
          <button
            type="button"
            disabled={!canChoose}
            onClick={() => setChoosingCover(true)}
            title={canChoose ? undefined : 'Add a photo of a print, or an image beside the STL, to use it as the cover'}
          >
            Choose cover…
          </button>
          <button type="button" onClick={() => void actions.rename(item.path)}>
            Rename
          </button>
          <button type="button" onClick={() => void actions.moveTo([item.path])}>
            Move to…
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
      <div className="viewer">
        <StlViewer
          url={api.fileContentUrl(id)}
          thumbnail={
            data.file.hash === null
              ? undefined
              : {
                  exists: data.file.thumbnailUrl !== null,
                  save: (png) => api.uploadThumbnail(data.file.hash!, png),
                  reset: () => api.deleteThumbnail(data.file.hash!),
                }
          }
        />
      </div>
      {images.length > 0 && (
        <section>
          <h3 className="section-title">Images in this folder</h3>
          <FolderImages
            className="folder-images"
            images={images}
            cover={cover?.kind === 'image' ? cover.path : null}
            setCover={(img) => api.setCover(item.id, { kind: 'image', path: img.path })}
          />
        </section>
      )}
      <Prints itemId={item.id} photos={photos} cover={cover} adder={photoAdder} />
      {choosingCover && (
        <CoverPicker
          current={cover}
          save={(choice) => api.setCover(item.id, choice)}
          candidates={coverCandidates(photos, images, [])}
          defaultHint="Same-name image, else Thumbnail"
          onClose={() => setChoosingCover(false)}
        />
      )}
    </section>
  );
}
