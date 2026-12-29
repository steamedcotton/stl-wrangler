import type { TrashEntry } from '@stl-wrangler/shared';
import { useState } from 'react';
import { api } from '../lib/api';
import { useDialogs } from '../lib/dialogs';
import { formatBytes } from '../lib/format';
import { parentOf } from '../lib/paths';
import { useRefresh } from '../lib/refresh';
import { routeHref } from '../lib/route';
import { useFetch } from '../lib/useFetch';

const KIND = { set: 'Model Set', model: 'Model', stl: 'STL', part: 'Part', folder: 'Folder' } as const;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Where an entry came from, as the user would describe it. */
function origin(e: TrashEntry): string {
  if (e.kind === 'part' && e.modelName) return `Part of ${e.modelName}`;
  const folder = parentOf(e.originalPath);
  return folder === '' ? 'From the library' : `From ${folder}`;
}

export function TrashView({ version }: { version: number }) {
  const { data, error } = useFetch('trash', version, () => api.trashList());
  const dialogs = useDialogs();
  const refresh = useRefresh();
  const [busy, setBusy] = useState<number | 'cleanup' | null>(null);

  const restore = async (e: TrashEntry) => {
    setBusy(e.id);
    try {
      const result = await api.restore(e.id);
      refresh();
      if (result.warnings.length > 0) {
        await dialogs.confirm({
          title: `${e.name} is back`,
          warnings: result.warnings,
          confirmLabel: 'OK',
          notice: true,
        });
      }
    } catch (err) {
      await dialogs.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const cleanUp = async () => {
    setBusy('cleanup');
    try {
      const s = await api.cleanupSummary();
      const warnings: string[] = [];
      if (s.trashEntries > 0) {
        warnings.push(
          `${plural(s.trashEntries, 'item')} in the Trash (${formatBytes(s.trashBytes)}) will be deleted from disk for good, with their tags and photos.`,
        );
      }
      if (s.missingStls + s.missingModels > 0) {
        const what = [
          s.missingStls > 0 && plural(s.missingStls, 'STL'),
          s.missingModels > 0 && plural(s.missingModels, 'Model'),
        ]
          .filter(Boolean)
          .join(' and ');
        warnings.push(
          `${what} Missing for more than ${s.missingDays} days will be forgotten, with their tags and photos.`,
        );
      }
      if (warnings.length === 0) {
        await dialogs.confirm({
          title: 'Nothing to clean up',
          warnings: ['The Trash is empty and nothing has been Missing for long.'],
          confirmLabel: 'OK',
          notice: true,
        });
        return;
      }
      warnings.push('This can’t be undone.');
      if (!(await dialogs.confirm({ title: 'Clean up?', warnings, confirmLabel: 'Delete for good' }))) return;
      await api.cleanUp();
      refresh();
    } catch (err) {
      await dialogs.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const total = (data ?? []).reduce((n, e) => n + e.size, 0);
  return (
    <section className="page">
      <header className="detail-header">
        <h2>Trash</h2>
        {data && data.length > 0 && (
          <span className="card-meta">
            {plural(data.length, 'item')} · {formatBytes(total)}
          </span>
        )}
        <div className="toolbar inline">
          <button type="button" disabled={busy !== null} onClick={() => void cleanUp()}>
            Clean up…
          </button>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {data && data.length === 0 && (
        <p className="empty">
          The Trash is empty. Things you delete go here, and stay restorable until you clean up.{' '}
          <a href={routeHref({ view: 'folder', path: '' })}>Back to the library</a>
        </p>
      )}
      {data && data.length > 0 && (
        <ul className="trash-list">
          {data.map((e) => (
            <li key={e.id}>
              <span className="trash-cover">{e.coverUrl && <img src={e.coverUrl} alt="" loading="lazy" />}</span>
              <span className="trash-name">
                <strong title={e.originalPath}>{e.name}</strong>
                <small>
                  {KIND[e.kind]} · {origin(e)}
                </small>
              </span>
              <small className="trash-meta">
                {e.kind !== 'stl' && e.kind !== 'part' && `${plural(e.stlCount, 'STL')} · `}
                {formatBytes(e.size)}
                <br />
                Deleted {new Date(e.trashedAt).toLocaleString()}
              </small>
              <button type="button" disabled={busy !== null} onClick={() => void restore(e)}>
                {busy === e.id ? 'Restoring…' : 'Restore'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
