import { useState } from 'react';
import { api } from '../lib/api';
import type { TagChanges, TagTarget } from '../lib/dialogs';
import { addTag, effectiveChanges, removeTag, tagChips } from '../lib/tagEditing';
import { normalizeTag } from '../lib/tags';
import { useFetch } from '../lib/useFetch';
import { Modal } from './Modal';

const MAX_SUGGESTIONS = 8;

/**
 * Edits the tags of one Item or many. Changes are staged and applied together
 * on Save. With many Items, a tag only some have shows as "2/5"; clicking it
 * gives it to all.
 */
export function TagEditor({ items, onDone }: { items: TagTarget[]; onDone: (v: TagChanges | null) => void }) {
  const [changes, setChanges] = useState<TagChanges>({ add: [], remove: [] });
  const [text, setText] = useState('');
  const [highlight, setHighlight] = useState(-1);
  const { data: known } = useFetch('tags', 0, () => api.tags());

  const chips = tagChips(items, changes);
  const typed = normalizeTag(text);
  const onAll = new Set(chips.filter((c) => c.coverage === 'all').map((c) => c.name));
  const needle = typed ?? '';
  // Existing tags not already on every Item; names starting with what's typed first.
  const suggestions = (known ?? [])
    .filter((t) => !onAll.has(t.name) && (needle === '' || t.name.includes(needle)))
    .sort((a, b) => Number(b.name.startsWith(needle)) - Number(a.name.startsWith(needle)) || b.count - a.count)
    .slice(0, MAX_SUGGESTIONS);

  const add = (tag: string) => {
    setChanges((c) => addTag(c, tag));
    setText('');
    setHighlight(-1);
  };
  const pending = effectiveChanges(items, changes);
  const dirty = pending.add.length + pending.remove.length > 0;
  const title = items.length === 1 ? `Tags for ${items[0]!.name}` : `Tags for ${items.length} Items`;

  return (
    <Modal title={title} onCancel={() => onDone(null)}>
      <ul className="tag-chips" aria-label="Tags">
        {chips.length === 0 && <li className="empty">No tags yet.</li>}
        {chips.map((chip) => (
          <li key={chip.name} className={chip.coverage}>
            {chip.coverage === 'some' ? (
              <button
                type="button"
                className="chip-label"
                title="Give this tag to all of them"
                onClick={() => add(chip.name)}
              >
                #{chip.name}{' '}
                <small>
                  {chip.count}/{items.length}
                </small>
              </button>
            ) : (
              <span className="chip-label">#{chip.name}</span>
            )}
            <button
              type="button"
              className="chip-remove"
              aria-label={`Remove #${chip.name}`}
              onClick={() => setChanges((c) => removeTag(c, chip.name))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const pick = highlight >= 0 ? suggestions[highlight]?.name : typed;
          if (pick) add(pick);
          // An empty box: Enter saves.
          else if (text.trim() === '' && dirty) onDone(pending);
        }}
      >
        <label className="field">
          Add a tag
          <input
            autoFocus
            value={text}
            placeholder="e.g. miniature"
            aria-autocomplete="list"
            onChange={(e) => {
              setText(e.target.value);
              setHighlight(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHighlight((h) => Math.max(h - 1, -1));
              } else if ((e.key === ',' || e.key === ' ') && typed) {
                e.preventDefault();
                add(typed);
              } else if (e.key === 'Backspace' && text === '' && changes.add.length > 0) {
                const last = changes.add[changes.add.length - 1]!;
                setChanges((c) => ({ ...c, add: c.add.filter((t) => t !== last) }));
              }
            }}
          />
        </label>
        {text.trim() !== '' && !typed && <p className="error small">Tags use letters, digits and “-”.</p>}
        {typed && typed !== text.trim().toLowerCase().replace(/^#+/, '') && (
          <p className="hint">Will be saved as #{typed}</p>
        )}
      </form>
      {suggestions.length > 0 && (
        <ul className="suggestions" role="listbox" aria-label="Existing tags">
          {suggestions.map((s, i) => (
            <li key={s.name} role="option" aria-selected={i === highlight}>
              <button type="button" className={i === highlight ? 'active' : undefined} onClick={() => add(s.name)}>
                #{s.name} <small>{s.count}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <footer>
        <button type="button" onClick={() => onDone(null)}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!dirty} onClick={() => onDone(pending)}>
          Save
        </button>
      </footer>
    </Modal>
  );
}
