import type { OperationResult } from '@stl-wrangler/shared';
import { useMemo } from 'react';
import { api } from '../lib/api';
import { baseName, joinPath, parentOf } from '../lib/paths';
import { useRefresh } from '../lib/refresh';
import { useDialogs, type DialogsApi, type TagTarget } from '../lib/dialogs';

// What the user can do to the library. Each action asks for what it needs,
// previews it, asks the user to confirm if the server has warnings, runs it,
// then refreshes the screen. Each resolves true if something changed.

interface Operation {
  title: string;
  confirmLabel: string;
  run: (preview: boolean) => Promise<OperationResult>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function perform(dialogs: DialogsApi, refresh: () => void, op: Operation): Promise<boolean> {
  try {
    const { warnings } = await op.run(true);
    if (warnings.length > 0 && !(await dialogs.confirm({ title: op.title, warnings, confirmLabel: op.confirmLabel }))) {
      return false;
    }
    await op.run(false);
    refresh();
    return true;
  } catch (err) {
    await dialogs.error(message(err));
    return false;
  }
}

export function useActions() {
  const dialogs = useDialogs();
  const refresh = useRefresh();

  return useMemo(
    () => ({
      async newFolder(parent: string): Promise<boolean> {
        const name = await dialogs.prompt({ title: 'New folder', label: 'Name', confirmLabel: 'Create' });
        if (name === null) return false;
        try {
          await api.createFolder(parent, name);
          refresh();
          return true;
        } catch (err) {
          await dialogs.error(message(err));
          return false;
        }
      },

      /** Moves Models, Standalone STLs or Parts to the Trash, after confirming. */
      deleteToTrash(paths: string[]): Promise<boolean> {
        return perform(dialogs, refresh, {
          title:
            paths.length === 1
              ? `Move ${baseName(paths[0]!)} to the Trash?`
              : `Move ${paths.length} items to the Trash?`,
          confirmLabel: 'Move to Trash',
          run: (preview) => api.trash(paths, preview),
        });
      },

      /** Renames a folder, Model or STL. Resolves to its new path, or null if nothing changed. */
      async rename(path: string): Promise<string | null> {
        const current = baseName(path);
        const isStl = current.toLowerCase().endsWith('.stl');
        const name = await dialogs.prompt({
          title: `Rename ${current}`,
          label: 'New name',
          initial: current,
          confirmLabel: 'Rename',
          selectTo: isStl ? current.length - 4 : current.length,
        });
        if (name === null) return null;
        const renamed = await perform(dialogs, refresh, {
          title: `Rename ${current}`,
          confirmLabel: 'Rename',
          run: (preview) => api.rename(path, name, preview),
        });
        // The server trims the name the same way.
        return renamed ? joinPath(parentOf(path), name.trim()) : null;
      },

      async moveTo(paths: string[]): Promise<boolean> {
        const what = paths.length === 1 ? baseName(paths[0]!) : `${paths.length} items`;
        const to = await dialogs.pickFolder({ title: `Move ${what}`, confirmLabel: 'Move to', moving: paths });
        if (to === null) return false;
        return perform(dialogs, refresh, {
          title: `Move ${what}`,
          confirmLabel: 'Move',
          run: (preview) => api.move(paths, to, preview),
        });
      },

      markModels(folders: string[]): Promise<boolean> {
        const what = folders.length === 1 ? baseName(folders[0]!) : `${folders.length} folders`;
        return perform(dialogs, refresh, {
          title: `Mark ${what} as ${folders.length === 1 ? 'a Model' : 'Models'}`,
          confirmLabel: 'Mark',
          run: (preview) => api.markModels(folders, preview),
        });
      },

      async editTags(items: TagTarget[]): Promise<boolean> {
        const changes = await dialogs.editTags(items);
        if (changes === null) return false;
        try {
          await api.tagItems(
            items.map((i) => i.id),
            changes.add,
            changes.remove,
          );
          refresh();
          return true;
        } catch (err) {
          await dialogs.error(message(err));
          return false;
        }
      },

      markSet(folder: string): Promise<boolean> {
        return perform(dialogs, refresh, {
          title: `Mark ${baseName(folder)} as a Model Set`,
          confirmLabel: 'Mark',
          run: (preview) => api.markSet(folder, preview),
        });
      },

      async unmarkSet(id: number, name: string): Promise<boolean> {
        // Always asks: the server's warnings say what the folder becomes and what is lost.
        try {
          const { warnings } = await api.unmarkSet(id, true);
          const ok = await dialogs.confirm({ title: `Unmark ${name}`, warnings, confirmLabel: 'Unmark' });
          if (!ok) return false;
          await api.unmarkSet(id, false);
          refresh();
          return true;
        } catch (err) {
          await dialogs.error(message(err));
          return false;
        }
      },

      async unmarkModel(id: number, name: string): Promise<boolean> {
        // Unmarking always asks: it changes what the folder is.
        const op: Operation = {
          title: `Unmark ${name}`,
          confirmLabel: 'Unmark',
          run: (preview) => api.unmarkModel(id, preview),
        };
        try {
          const { warnings } = await op.run(true);
          const ok = await dialogs.confirm({
            title: op.title,
            warnings: [`${name} will become a plain folder, and its STLs Standalone STLs.`, ...warnings],
            confirmLabel: op.confirmLabel,
          });
          if (!ok) return false;
          await op.run(false);
          refresh();
          return true;
        } catch (err) {
          await dialogs.error(message(err));
          return false;
        }
      },
    }),
    [dialogs, refresh],
  );
}
