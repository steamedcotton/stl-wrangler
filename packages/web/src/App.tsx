import type { LibraryFile } from '@stl-wrangler/shared';
import { useEffect, useState } from 'react';
import { StlViewer } from './components/StlViewer';
import { api } from './lib/api';
import { formatBytes } from './lib/format';

export function App() {
  const [files, setFiles] = useState<LibraryFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<LibraryFile | null>(null);

  useEffect(() => {
    api.listFiles().then(setFiles, (err: unknown) => setError(String(err)));
  }, []);

  return (
    <div className="layout">
      <aside className="file-list">
        <h1>STL Wrangler</h1>
        {error && <p className="error">{error}</p>}
        <ul>
          {files.map((f) => (
            <li key={f.id}>
              <button className={f.id === selected?.id ? 'active' : ''} onClick={() => setSelected(f)}>
                <span>{f.path}</span>
                <small>{formatBytes(f.size)}</small>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <main className="viewer">
        {selected ? <StlViewer url={api.fileContentUrl(selected.id)} /> : <p>Select a file to view it.</p>}
      </main>
    </div>
  );
}
