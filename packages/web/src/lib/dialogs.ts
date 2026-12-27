import { createContext, useContext } from 'react';

// The API of <DialogsProvider> (components/Dialogs.tsx): modal dialogs that
// resolve with the user's answer, or null if they cancelled.

export interface PromptOptions {
  title: string;
  label: string;
  initial?: string;
  confirmLabel: string;
  /** Characters of `initial` to pre-select, e.g. the name without `.stl`. */
  selectTo?: number;
}
export interface ConfirmOptions {
  title: string;
  warnings: string[];
  confirmLabel: string;
  /** Just tells the user something: no Cancel button. */
  notice?: boolean;
}
export interface PickFolderOptions {
  title: string;
  confirmLabel: string;
  /** Paths being moved: they and anything inside them can't be the destination. */
  moving: string[];
}

export interface TagTarget {
  id: number;
  name: string;
  tags: string[];
}
export interface TagChanges {
  add: string[];
  remove: string[];
}

export interface DialogsApi {
  prompt(options: PromptOptions): Promise<string | null>;
  confirm(options: ConfirmOptions): Promise<boolean>;
  pickFolder(options: PickFolderOptions): Promise<string | null>;
  error(message: string): Promise<void>;
  /** Edit the tags of one or many Items. Resolves with what to change, or null. */
  editTags(items: TagTarget[]): Promise<TagChanges | null>;
}

export const DialogsContext = createContext<DialogsApi | null>(null);

export function useDialogs(): DialogsApi {
  const dialogs = useContext(DialogsContext);
  if (!dialogs) throw new Error('useDialogs needs a <DialogsProvider>');
  return dialogs;
}
