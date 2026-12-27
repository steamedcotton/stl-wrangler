import { useState } from 'react';

export interface Selection {
  keys: ReadonlySet<string>;
  /** Last key clicked without Shift: where a Shift-click range starts. */
  anchor: string | null;
}

export const emptySelection: Selection = { keys: new Set(), anchor: null };

/**
 * A click on `key`. Plain clicks toggle it; Shift-clicks select everything
 * from the anchor to `key` in `order` (the on-screen order).
 */
export function clickSelection(sel: Selection, order: readonly string[], key: string, shift: boolean): Selection {
  const from = sel.anchor === null ? -1 : order.indexOf(sel.anchor);
  const to = order.indexOf(key);
  if (shift && from !== -1 && to !== -1) {
    const keys = new Set(sel.keys);
    for (const k of order.slice(Math.min(from, to), Math.max(from, to) + 1)) keys.add(k);
    return { keys, anchor: sel.anchor };
  }
  const keys = new Set(sel.keys);
  if (keys.has(key)) keys.delete(key);
  else keys.add(key);
  return { keys, anchor: key };
}

/**
 * Selection of on-screen items, reset whenever `scope` (e.g. the folder)
 * changes. Keys no longer in `order` (moved away, deleted) drop out.
 */
export function useSelection(scope: string, order: readonly string[]) {
  const [state, setState] = useState({ scope, sel: emptySelection });
  const sel = state.scope === scope ? state.sel : emptySelection;
  const selected = order.filter((k) => sel.keys.has(k));

  return {
    selected,
    isSelected: (key: string) => sel.keys.has(key),
    click: (key: string, shift: boolean) => setState({ scope, sel: clickSelection(sel, order, key, shift) }),
    selectAll: () => setState({ scope, sel: { keys: new Set(order), anchor: null } }),
    clear: () => setState({ scope, sel: emptySelection }),
  };
}
