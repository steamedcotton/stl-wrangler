import type { FolderImage } from '@stl-wrangler/shared';
import { useState } from 'react';
import { useRefresh } from '../lib/refresh';
import { useDialogs } from '../lib/dialogs';
import { Modal } from './Modal';

/**
 * Images found in a folder on disk, as a grid of squares. Clicking one opens
 * it large. With `setCover`, the viewer can make the shown image the Cover.
 */
export function FolderImages({
  images,
  cover,
  setCover,
  className = 'images',
}: {
  images: FolderImage[];
  /** Library path of the image that is the Cover now, if one of these is. */
  cover?: string | null;
  setCover?: (image: FolderImage) => Promise<unknown>;
  className?: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = images.find((i) => i.path === open);

  return (
    <>
      <div className={className}>
        {images.map((img) => (
          <button
            key={img.path}
            type="button"
            className="image-tile"
            title={img.name}
            onClick={() => setOpen(img.path)}
          >
            <img src={img.url} alt={img.name} loading="lazy" />
            {cover === img.path && <span className="badge">Cover</span>}
          </button>
        ))}
      </div>
      {shown && (
        <ImageViewer
          images={images}
          image={shown}
          isCover={cover === shown.path}
          setCover={setCover}
          onShow={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function ImageViewer({
  images,
  image,
  isCover,
  setCover,
  onShow,
  onClose,
}: {
  images: FolderImage[];
  image: FolderImage;
  isCover: boolean;
  setCover?: (image: FolderImage) => Promise<unknown>;
  onShow: (path: string) => void;
  onClose: () => void;
}) {
  const dialogs = useDialogs();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const index = images.indexOf(image);
  const step = (by: number) => {
    const next = images[(index + by + images.length) % images.length];
    if (next) onShow(next.path);
  };

  const makeCover = async () => {
    if (!setCover) return;
    setBusy(true);
    try {
      await setCover(image);
      refresh();
    } catch (err) {
      await dialogs.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={image.name} onCancel={onClose} className="photo-viewer">
      <div
        className="photo-stage"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') step(-1);
          if (e.key === 'ArrowRight') step(1);
        }}
      >
        <img src={image.url} alt={image.name} />
      </div>
      <footer>
        {images.length > 1 && (
          <span className="photo-nav">
            <button type="button" onClick={() => step(-1)} aria-label="Previous image">
              ‹
            </button>
            {index + 1} / {images.length}
            <button type="button" onClick={() => step(1)} aria-label="Next image">
              ›
            </button>
          </span>
        )}
        <span className="hint" title={image.path}>
          {image.path}
        </span>
        <a className="button" href={image.url} target="_blank" rel="noreferrer">
          Open original
        </a>
        {setCover &&
          (isCover ? (
            <button type="button" disabled>
              Cover ✓
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => void makeCover()}>
              Set as cover
            </button>
          ))}
        <button type="button" className="primary" autoFocus onClick={onClose}>
          Close
        </button>
      </footer>
    </Modal>
  );
}
