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
  const { item, photos, cover } = data;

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
            disabled={photos.length === 0}
            onClick={() => setChoosingCover(true)}
            title={photos.length === 0 ? 'Add a photo of a print to use it as the cover' : undefined}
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
            Delete…
          </button>
        </div>
      </header>
      <div className="viewer">
        <StlViewer url={api.fileContentUrl(id)} />
      </div>
      <Prints itemId={item.id} photos={photos} cover={cover} adder={photoAdder} />
      {choosingCover && (
        <CoverPicker
          itemId={item.id}
          current={cover}
          candidates={coverCandidates(photos, [], [])}
          defaultHint="The Thumbnail"
          onClose={() => setChoosingCover(false)}
        />
      )}
    </section>
  );
}
