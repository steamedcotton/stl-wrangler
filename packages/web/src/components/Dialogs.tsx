import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DialogsContext,
  type ConfirmOptions,
  type DialogsApi,
  type PickFolderOptions,
  type PromptOptions,
} from '../lib/dialogs';
import { api } from '../lib/api';
import { baseName, isAtOrInside, parentOf } from '../lib/paths';
import { useFetch } from '../lib/useFetch';

// Modal dialogs with a promise API: `await dialogs.prompt(...)` resolves with
// the answer, or null if the user cancelled. One dialog at a time.

type Open =
  | ({ kind: 'prompt'; resolve: (v: string | null) => void } & PromptOptions)
  | ({ kind: 'confirm'; resolve: (v: boolean) => void } & ConfirmOptions)
  | ({ kind: 'pick'; resolve: (v: string | null) => void } & PickFolderOptions)
  | { kind: 'error'; message: string; resolve: () => void };

export function DialogsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);

  const dialogs = useMemo<DialogsApi>(
    () => ({
      prompt: (o) => new Promise((resolve) => setOpen({ kind: 'prompt', ...o, resolve })),
      confirm: (o) => new Promise((resolve) => setOpen({ kind: 'confirm', ...o, resolve })),
      pickFolder: (o) => new Promise((resolve) => setOpen({ kind: 'pick', ...o, resolve })),
      error: (message) => new Promise((resolve) => setOpen({ kind: 'error', message, resolve })),
    }),
    [],
  );

  const close = <T,>(resolve: (v: T) => void, value: T) => {
    setOpen(null);
    resolve(value);
  };

  return (
    <DialogsContext value={dialogs}>
      {children}
      {open?.kind === 'prompt' && (
        <PromptDialog {...open} onDone={(v) => close(open.resolve, v)} />
      )}
      {open?.kind === 'confirm' && (
        <Modal title={open.title} onCancel={() => close(open.resolve, false)}>
          <ul className="warnings">
            {open.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <footer>
            <button type="button" onClick={() => close(open.resolve, false)}>
              Cancel
            </button>
            <button type="button" className="primary" autoFocus onClick={() => close(open.resolve, true)}>
              {open.confirmLabel}
            </button>
          </footer>
        </Modal>
      )}
      {open?.kind === 'pick' && <FolderPicker {...open} onDone={(v) => close(open.resolve, v)} />}
      {open?.kind === 'error' && (
        <Modal title="That didn’t work" onCancel={() => close(open.resolve, undefined)}>
          <p className="error">{open.message}</p>
          <footer>
            <button type="button" className="primary" autoFocus onClick={() => close(open.resolve, undefined)}>
              OK
            </button>
          </footer>
        </Modal>
      )}
    </DialogsContext>
  );
}

/** A native <dialog> shown modally: Escape cancels, focus is trapped. */
function Modal({ title, onCancel, children }: { title: string; onCancel: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

function PromptDialog({ title, label, initial = '', confirmLabel, selectTo, onDone }: PromptOptions & { onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(0, selectTo ?? initial.length);
  }, [initial, selectTo]);

  return (
    <Modal title={title} onCancel={() => onDone(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim() !== '') onDone(value);
        }}
      >
        <label className="field">
          {label}
          <input ref={input} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <footer>
          <button type="button" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={value.trim() === '' || value === initial}>
            {confirmLabel}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/** Browse to a destination folder (a plain folder or a Model). */
function FolderPicker({ title, confirmLabel, moving, onDone }: PickFolderOptions & { onDone: (v: string | null) => void }) {
  const [folder, setFolder] = useState('');
  const [created, setCreated] = useState(0);
  const [newName, setNewName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data } = useFetch(`pick:${folder}`, created, () => api.listFolder(folder));

  const blocked = (p: string) => moving.some((m) => isAtOrInside(p, m));
  // Moving things into the folder they're already in does nothing.
  const alreadyHere = moving.every((m) => parentOf(m) === folder);
  const crumbs = folder === '' ? [] : folder.split('/');
  const destinations = [
    ...(data?.folders ?? []).map((f) => ({ path: f.path, name: f.name, model: false })),
    ...(data?.items ?? []).filter((i) => i.kind === 'model').map((i) => ({ path: i.path, name: i.name, model: true })),
  ].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const createHere = async () => {
    if (!newName?.trim()) return;
    try {
      const { path } = await api.createFolder(folder, newName);
      setNewName(null);
      setError(null);
      setCreated((n) => n + 1);
      setFolder(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Modal title={title} onCancel={() => onDone(null)}>
      <nav className="breadcrumbs picker-crumbs">
        <button type="button" className="link" onClick={() => setFolder('')}>
          Library
        </button>
        {crumbs.map((name, i) => (
          <span key={i}>
            <span className="sep">/</span>
            <button type="button" className="link" onClick={() => setFolder(crumbs.slice(0, i + 1).join('/'))}>
              {name}
            </button>
          </span>
        ))}
      </nav>
      {data?.modelId != null ? (
        <p className="empty">Inside the Model {baseName(folder)}. Moving here makes STLs its Parts.</p>
      ) : (
        <ul className="picker-list">
          {destinations.length === 0 && <li className="empty">No folders here.</li>}
          {destinations.map((d) => (
            <li key={d.path}>
              <button type="button" disabled={blocked(d.path)} onClick={() => setFolder(d.path)}>
                {d.model && <span className="badge">Model</span>}
                {d.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {newName !== null ? (
        <form
          className="picker-new"
          onSubmit={(e) => {
            e.preventDefault();
            void createHere();
          }}
        >
          <input autoFocus placeholder="New folder name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="submit">Create</button>
          <button type="button" onClick={() => setNewName(null)}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="link picker-new-link" onClick={() => setNewName('')}>
          + New folder here
        </button>
      )}
      {error && <p className="error">{error}</p>}
      <footer>
        <button type="button" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={blocked(folder) || alreadyHere}
          onClick={() => onDone(folder)}
        >
          {confirmLabel} {folder === '' ? 'Library' : baseName(folder)}
        </button>
      </footer>
    </Modal>
  );
}
