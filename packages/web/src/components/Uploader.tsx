import type { StagedUpload } from '@stl-wrangler/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { filesFromDrop, filesFromInput, prepareUpload, type PickedFile } from '../lib/picked';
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
 */
export function useUploader(
  folder: string,
  { allowNewModel, enabled = true }: { allowNewModel: boolean; enabled?: boolean },
): Uploader {
  const [flow, setFlow] = useState<Flow>({ phase: 'idle' });
  const [dragging, setDragging] = useState(false);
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

  // Drop anywhere on the page while this view is showing.
  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  });
  useEffect(() => {
    if (!idle || !enabled) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (hasFiles(e) && --depth <= 0) {
        depth = 0;
        setDragging(false);
      }
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || !e.dataTransfer) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void filesFromDrop(e.dataTransfer).then((picked) => startRef.current(picked));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [idle, enabled]);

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
          <p>Drop STLs or a folder to add them to {where}</p>
        </div>
      )}
      {flow.phase === 'uploading' && (
        <Modal title={`Uploading ${flow.count} ${flow.count === 1 ? 'file' : 'files'}…`} onCancel={() => flow.abort.abort()}>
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
