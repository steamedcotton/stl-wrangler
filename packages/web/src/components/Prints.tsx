import type { CoverChoice, PrintPhoto } from '@stl-wrangler/shared';
import { useRef, useState } from 'react';
import { api } from '../lib/api';
import { useDialogs } from '../lib/dialogs';
import { isPhoto } from '../lib/picked';
import { useRefresh } from '../lib/refresh';
import { Modal } from './Modal';

const isCover = (cover: CoverChoice | null, photo: PrintPhoto) => cover?.kind === 'photo' && cover.photoId === photo.id;

/** The Print Photos section of a Model or STL page. */
export function Prints({
  itemId,
  photos,
  cover,
  adder,
}: {
  itemId: number;
  photos: PrintPhoto[];
  cover: CoverChoice | null;
  adder: { add(files: File[]): void; busy: boolean; status: React.ReactNode };
}) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const shown = open === null ? undefined : photos.find((p) => p.id === open);

  return (
    <section className="prints" aria-labelledby="prints-heading">
      <header>
        <h3 id="prints-heading">Prints</h3>
        <button type="button" disabled={adder.busy} onClick={() => input.current?.click()}>
          Add photos…
        </button>
        {adder.status}
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])].filter(isPhoto);
            e.currentTarget.value = '';
            adder.add(files);
          }}
        />
      </header>
      {photos.length === 0 ? (
        <p className="empty">No photos of prints yet. Add some, or drop them on this page.</p>
      ) : (
        <ul className="photo-grid">
          {photos.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setOpen(p.id)} aria-label={`Open ${p.originalName ?? 'photo'}`}>
                <img src={p.previewUrl} alt="" loading="lazy" />
                {isCover(cover, p) && <span className="badge">Cover</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown && (
        <PhotoViewer
          itemId={itemId}
          photos={photos}
          photo={shown}
          cover={cover}
          onShow={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function PhotoViewer({
  itemId,
  photos,
  photo,
  cover,
  onShow,
  onClose,
}: {
  itemId: number;
  photos: PrintPhoto[];
  photo: PrintPhoto;
  cover: CoverChoice | null;
  onShow: (id: number) => void;
  onClose: () => void;
}) {
  const dialogs = useDialogs();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const index = photos.indexOf(photo);
  const step = (by: number) => {
    const next = photos[(index + by + photos.length) % photos.length];
    if (next) onShow(next.id);
  };

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      refresh();
    } catch (err) {
      await dialogs.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await dialogs.confirm({
      title: 'Delete this photo?',
      warnings: isCover(cover, photo) ? ['It’s the Cover. The default Cover will show instead.'] : [],
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await run(() => api.deletePhoto(photo.id));
    const rest = photos.filter((p) => p.id !== photo.id);
    const next = rest[Math.min(index, rest.length - 1)];
    if (next) onShow(next.id);
    else onClose();
  };

  return (
    <Modal title={photo.originalName ?? 'Print Photo'} onCancel={onClose} className="photo-viewer">
      <div
        className="photo-stage"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') step(-1);
          if (e.key === 'ArrowRight') step(1);
        }}
      >
        <img src={photo.url} alt={photo.originalName ?? 'Print Photo'} />
      </div>
      <footer>
        {photos.length > 1 && (
          <span className="photo-nav">
            <button type="button" onClick={() => step(-1)} aria-label="Previous photo">
              ‹
            </button>
            {index + 1} / {photos.length}
            <button type="button" onClick={() => step(1)} aria-label="Next photo">
              ›
            </button>
          </span>
        )}
        <span className="hint">Added {new Date(photo.createdAt).toLocaleDateString()}</span>
        <button type="button" disabled={busy} onClick={() => void remove()}>
          Delete
        </button>
        {isCover(cover, photo) ? (
          <button type="button" disabled>
            Cover ✓
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => api.setCover(itemId, { kind: 'photo', photoId: photo.id }))}
          >
            Set as cover
          </button>
        )}
        <button type="button" className="primary" autoFocus onClick={onClose}>
          Close
        </button>
      </footer>
    </Modal>
  );
}
