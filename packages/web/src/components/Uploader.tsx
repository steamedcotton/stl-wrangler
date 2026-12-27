import type { StagedUpload } from '@stl-wrangler/shared';
import { useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { filesFromInput, isPhoto, prepareUpload, type PickedFile } from '../lib/picked';
import { useFileDrop } from '../lib/useFileDrop';
import { useRefresh } from '../lib/refresh';
import { routeHref } from '../lib/route';
import { Modal } from './Modal';
import { UploadReview } from './UploadReview';

// Adding STLs: drop them anywhere on the page or pick them with a button.
// They're uploaded to the server's staging area first; the user then sees
// Duplicates and renames, chooses what to add, and confirms.

type Flow =
  | { phase: 'idle' }
  | { phase: 'uploading'; count: number; progress: number; abort: AbortController }
  | { phase: 'review'; staged: StagedUpload; skipped: number; folderName: string | null }
  | { phase: 'error'; message: string };

export interface Uploader {
  /** Upload these, then ask the user to review. */
  start(picked: PickedFile[]): void;
  /** Buttons that open the file pickers. */
  buttons: ReactNode;
  /** The drop overlay and dialogs; render once. */
  ui: ReactNode;
}

/**
 * Uploads into `folder`. `allowNewModel` offers "Put them in a new Model"
 * (not inside a Model). While `enabled` is false, drops are ignored.
 * `onImages` takes drops of only images (Print Photos).
 */
export function useUploader(
  folder: string,
  {
    allowNewModel,
    enabled = true,
    onImages,
  }: { allowNewModel: boolean; enabled?: boolean; onImages?: (files: File[]) => void },
): Uploader {
  const [flow, setFlow] = useState<Flow>({ phase: 'idle' });
  const refresh = useRefresh();
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const idle = flow.phase === 'idle';

  const start = (picked: PickedFile[]) => {
    const prepared = prepareUpload(picked);
    if (prepared.files.length === 0) {
      setFlow({ phase: 'error', message: picked.length === 0 ? 'Nothing to add.' : 'Only STL files can be added.' });
      return;
    }
    const abort = new AbortController();
    setFlow({ phase: 'uploading', count: prepared.files.length, progress: 0, abort });
    api
      .stageUpload(
        folder,
        prepared.files,
        (progress) => setFlow((f) => (f.phase === 'uploading' ? { ...f, progress } : f)),
        abort.signal,
      )
      .then(
        (staged) => setFlow({ phase: 'review', staged, skipped: prepared.skipped, folderName: prepared.folderName }),
        (err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') setFlow({ phase: 'idle' });
          else setFlow({ phase: 'error', message: err instanceof Error ? err.message : String(err) });
        },
      );
  };

  // Drop anywhere on the page while this view is showing. Only images, on a
  // page that takes Print Photos: those go to `onImages`.
  const dragging = useFileDrop((picked) => {
    const images = picked.filter((p) => isPhoto(p.file));
    if (onImages && images.length > 0 && images.length === picked.length) onImages(images.map((p) => p.file));
    else start(picked);
  }, idle && enabled);

  const onInput = (input: HTMLInputElement | null) => {
    if (input?.files && input.files.length > 0) start(filesFromInput(input.files));
    if (input) input.value = '';
  };

  const buttons = (
    <>
      <button type="button" onClick={() => filesInput.current?.click()}>
        Add STLs…
      </button>
      <button type="button" onClick={() => folderInput.current?.click()}>
        Add a folder…
      </button>
      <input ref={filesInput} type="file" accept=".stl" multiple hidden onChange={(e) => onInput(e.currentTarget)} />
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        // Not in React's types; lets the user pick a whole folder.
        {...{ webkitdirectory: '' }}
        onChange={(e) => onInput(e.currentTarget)}
      />
    </>
  );

  const where = folder === '' ? 'the library' : folder.slice(folder.lastIndexOf('/') + 1);
  const ui = (
    <>
      {dragging && idle && (
        <div className="drop-overlay" aria-hidden>
          <p>
            Drop STLs or a folder to add them to {where}
            {onImages && <>, or photos of your prints</>}
          </p>
        </div>
      )}
      {flow.phase === 'uploading' && (
        <Modal
          title={`Uploading ${flow.count} ${flow.count === 1 ? 'file' : 'files'}…`}
          onCancel={() => flow.abort.abort()}
        >
          <progress value={flow.progress} max={1} className="upload-progress" />
          <footer>
            <button type="button" onClick={() => flow.abort.abort()}>
              Cancel
            </button>
          </footer>
        </Modal>
      )}
      {flow.phase === 'review' && (
        <UploadReview
          staged={flow.staged}
          skipped={flow.skipped}
          suggestedModelName={flow.folderName}
          allowNewModel={allowNewModel}
          where={where}
          onCancel={() => {
            void api.discardUpload(flow.staged.id);
            setFlow({ phase: 'idle' });
          }}
          onDone={(modelId) => {
            setFlow({ phase: 'idle' });
            refresh();
            if (modelId !== null) window.location.assign(routeHref({ view: 'model', id: modelId, partId: null }));
          }}
        />
      )}
      {flow.phase === 'error' && (
        <Modal title="Couldn’t add those files" onCancel={() => setFlow({ phase: 'idle' })}>
          <p className="error">{flow.message}</p>
          <footer>
            <button type="button" className="primary" autoFocus onClick={() => setFlow({ phase: 'idle' })}>
              OK
            </button>
          </footer>
        </Modal>
      )}
    </>
  );

  return { start, buttons, ui };
}
