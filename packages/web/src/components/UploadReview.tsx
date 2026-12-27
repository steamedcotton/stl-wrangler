import type { StagedUpload } from '@stl-wrangler/shared';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';
import { Modal } from './Modal';

/** Shows what was staged (Duplicates, renames, rejects); the user picks what to add. */
export function UploadReview({
  staged,
  skipped,
  suggestedModelName,
  allowNewModel,
  where,
  onCancel,
  onDone,
}: {
  staged: StagedUpload;
  skipped: number;
  suggestedModelName: string | null;
  allowNewModel: boolean;
  where: string;
  onCancel: () => void;
  onDone: (modelId: number | null) => void;
}) {
  const usable = staged.files.filter((f) => f.rejected === null);
  const [include, setInclude] = useState(() => new Set(usable.map((f) => f.index)));
  const [asModel, setAsModel] = useState(allowNewModel && suggestedModelName !== null);
  const [modelName, setModelName] = useState(suggestedModelName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const duplicates = usable.filter((f) => f.duplicates.length > 0 || f.duplicatesInUpload.length > 0);
  const chosen = usable.filter((f) => include.has(f.index));
  const canAdd = chosen.length > 0 && !busy && (!asModel || modelName.trim() !== '');

  const toggle = (index: number) =>
    setInclude((s) => {
      const next = new Set(s);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.commitUpload(staged.id, {
        skip: staged.files.filter((f) => !include.has(f.index)).map((f) => f.index),
        ...(asModel ? { newModel: modelName } : {}),
      });
      onDone(result.modelId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add to ${where}`} onCancel={onCancel}>
      {allowNewModel && (
        <div className="upload-model">
          <label>
            <input type="checkbox" checked={asModel} onChange={(e) => setAsModel(e.target.checked)} /> Put them in a new
            Model
          </label>
          {asModel && (
            <input
              aria-label="Model name"
              placeholder="Model name"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
            />
          )}
        </div>
      )}
      {duplicates.length > 0 && (
        <p className="upload-warning">
          {duplicates.length === 1 ? '1 file is a Duplicate' : `${duplicates.length} files are Duplicates`} of STLs
          you already have.{' '}
          <button
            type="button"
            className="link"
            onClick={() =>
              setInclude((s) => new Set([...s].filter((i) => !duplicates.some((d) => d.index === i))))
            }
          >
            Leave them out
          </button>
        </p>
      )}
      <ul className="upload-list">
        {staged.files.map((f) => (
          <li key={f.index} className={f.rejected ? 'rejected' : undefined}>
            <label>
              <input
                type="checkbox"
                disabled={f.rejected !== null}
                checked={include.has(f.index)}
                onChange={() => toggle(f.index)}
              />
              <span className="upload-name" title={f.path}>
                {f.path}
              </span>
              <small>{f.rejected === null && formatBytes(f.size)}</small>
            </label>
            {f.rejected && <div className="upload-note">{f.rejected}</div>}
            {f.duplicates.length > 0 && (
              <div className="upload-note warn">Same as {f.duplicates.join(', ')}</div>
            )}
            {f.duplicatesInUpload.length > 0 && (
              <div className="upload-note warn">Same as {f.duplicatesInUpload.join(', ')} in this upload</div>
            )}
            {f.renamedTo && !asModel && <div className="upload-note">Name taken: will be saved as {f.renamedTo}</div>}
          </li>
        ))}
      </ul>
      {skipped > 0 && (
        <p className="hint">
          {skipped} other {skipped === 1 ? 'file was' : 'files were'} left out: only STLs are added.
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!canAdd} onClick={() => void add()}>
          {busy ? 'Adding…' : `Add ${chosen.length} ${chosen.length === 1 ? 'file' : 'files'}`}
        </button>
      </footer>
    </Modal>
  );
}
