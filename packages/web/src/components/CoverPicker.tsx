import { useState } from 'react';
import { sameChoice, type Candidate } from '../lib/covers';
import { useRefresh } from '../lib/refresh';
import { Modal } from './Modal';

/** Picks a Cover from `candidates` and saves it with `save`: an Item's, or a plain folder's. */
export function CoverPicker<T>({
  current,
  candidates,
  save,
  defaultHint,
  onClose,
}: {
  current: T | null;
  candidates: Candidate<T>[];
  save: (choice: T | null) => Promise<unknown>;
  /** What the default Cover is, in words. */
  defaultHint: string;
  onClose: () => void;
}) {
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (choice: T | null) => {
    setBusy(true);
    try {
      await save(choice);
      refresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Choose a cover" onCancel={onClose} className="wide">
      <ul className="cover-grid">
        {candidates.map((c) => (
          <li key={c.key}>
            <button
              type="button"
              disabled={busy}
              className={sameChoice(c.choice, current) ? 'active' : undefined}
              aria-pressed={sameChoice(c.choice, current)}
              onClick={() => void choose(c.choice)}
              title={c.label}
            >
              <span className="cover-thumb">
                {c.url ? <img src={c.url} alt="" loading="lazy" /> : <span>{defaultHint}</span>}
              </span>
              <span className="cover-label">{c.label}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </footer>
    </Modal>
  );
}
