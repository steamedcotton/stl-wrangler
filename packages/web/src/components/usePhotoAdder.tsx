import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useDialogs } from '../lib/dialogs';
import { makePreview } from '../lib/photoPreview';
import { useRefresh } from '../lib/refresh';

/**
 * Adds Print Photos to an Item one at a time: each gets a preview rendered
 * here, then is uploaded. `status` shows progress while it runs.
 */
export function usePhotoAdder(itemId: number | undefined): {
  add(files: File[]): void;
  busy: boolean;
  status: ReactNode;
} {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const dialogs = useDialogs();
  const refresh = useRefresh();

  const add = (files: File[]) => {
    if (itemId === undefined || files.length === 0 || progress) return;
    void (async () => {
      const failed: string[] = [];
      for (const [i, file] of files.entries()) {
        setProgress({ done: i, total: files.length });
        try {
          await api.uploadPhoto(itemId, file, await makePreview(file));
        } catch (err) {
          failed.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      setProgress(null);
      refresh();
      if (failed.length > 0) {
        await dialogs.error(
          `${failed.length === 1 ? 'A photo wasn’t' : `${failed.length} photos weren’t`} added.\n\n${failed.join('\n')}`,
        );
      }
    })();
  };

  const status = progress && (
    <span className="hint" role="status">
      Adding photo {progress.done + 1} of {progress.total}…
    </span>
  );
  return { add, busy: progress !== null, status };
}
