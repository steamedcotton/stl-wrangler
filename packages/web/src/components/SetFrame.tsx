import type { ModelSuggestion, SetDetail } from '@stl-wrangler/shared';
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { setCoverCandidates } from '../lib/covers';
import { formatBytes } from '../lib/format';
import { useFetch } from '../lib/useFetch';
import { Cover } from './ItemCard';
import { CoverPicker } from './CoverPicker';
import { Modal } from './Modal';
import { Prints } from './Prints';
import { TagList } from './TagList';
import { useActions } from './useActions';
import type { usePhotoAdder } from './usePhotoAdder';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * A Model Set's folder page around its contents (`children`): a header with
 * what the Set is and what can be done to it as a whole, then its Prints.
 */
export function SetFrame({
  setId,
  version,
  photoAdder,
  children,
}: {
  setId: number;
  version: number;
  photoAdder: ReturnType<typeof usePhotoAdder>;
  children: ReactNode;
}) {
  const { data, error } = useFetch(`set:${setId}`, version, () => api.set(setId));
  const actions = useActions();
  const [choosingCover, setChoosingCover] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  if (error)
    return (
      <>
        <p className="error">{error}</p>
        {children}
      </>
    );
  if (!data) return children;
  const { item, photos, images, models, cover, looseStlCount, suggestions } = data;

  return (
    <>
      <header className="detail-header set-header">
        <div className="set-cover">
          <Cover url={item.coverUrl} alt="" />
        </div>
        <div>
          <div className="set-kind">Model Set</div>
          <h2>{item.name}</h2>
          <span className="card-meta">
            {plural(item.modelCount, 'Model')} · {plural(item.partCount, 'STL')} · {formatBytes(item.size)}
            {looseStlCount > 0 && ` · ${looseStlCount} not in a Model`}
          </span>
          <TagList tags={item.tags} links />
          <div className="toolbar inline">
            <button type="button" onClick={() => void actions.editTags([item])}>
              Edit tags
            </button>
            <button type="button" onClick={() => setChoosingCover(true)}>
              Choose cover…
            </button>
            {suggestions.length > 0 && (
              <button type="button" onClick={() => setSuggesting(true)}>
                Mark as Models…
              </button>
            )}
            <button type="button" onClick={() => void actions.unmarkSet(setId, item.name)}>
              Unmark Model Set
            </button>
          </div>
        </div>
      </header>
      {children}
      <Prints itemId={item.id} photos={photos} cover={cover} adder={photoAdder} />
      {choosingCover && (
        <CoverPicker
          current={cover}
          save={(choice) => api.setCover(item.id, choice)}
          candidates={setCoverCandidates(item.path, photos, images, models)}
          defaultHint="The first image in the Set, else the largest STL"
          onClose={() => setChoosingCover(false)}
        />
      )}
      {suggesting && (
        <MarkSuggestions
          data={data}
          onClose={() => setSuggesting(false)}
          mark={(folders) => actions.markModels(folders)}
        />
      )}
    </>
  );
}

/**
 * Folders in the Set that look like Models, for the user to check. Nothing is
 * marked without being chosen here.
 */
function MarkSuggestions({
  data,
  onClose,
  mark,
}: {
  data: SetDetail;
  onClose: () => void;
  mark: (folders: string[]) => Promise<boolean>;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(data.suggestions.map((s) => s.path)));
  const toggle = (p: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  const label = (s: ModelSuggestion) => s.path.slice(data.item.path.length + 1);
  const all = chosen.size === data.suggestions.length;

  return (
    <Modal title={`Mark Models in ${data.item.name}`} onCancel={onClose} className="wide">
      <p className="hint">
        These folders have STLs that aren’t in a Model yet. Each one, with everything under it, would become a Model.
      </p>
      <p>
        <button
          type="button"
          className="link"
          onClick={() => setChosen(all ? new Set() : new Set(data.suggestions.map((s) => s.path)))}
        >
          {all ? 'Select none' : 'Select all'}
        </button>
      </p>
      <ul className="upload-list">
        {data.suggestions.map((s) => (
          <li key={s.path}>
            <label>
              <input type="checkbox" checked={chosen.has(s.path)} onChange={() => toggle(s.path)} />
              <span className="upload-name" title={s.path}>
                {label(s)}
              </span>
              <small>{plural(s.stlCount, 'STL')}</small>
            </label>
          </li>
        ))}
      </ul>
      <footer>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={chosen.size === 0}
          onClick={() =>
            void mark(data.suggestions.map((s) => s.path).filter((p) => chosen.has(p))).then((ok) => {
              if (ok) onClose();
            })
          }
        >
          Mark {chosen.size === 1 ? '1 Model' : `${chosen.size} Models`}
        </button>
      </footer>
    </Modal>
  );
}
