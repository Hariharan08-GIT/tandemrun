'use client';
import { useMemo, useState } from 'react';
import { parseDiff } from '../lib/derive';

const MAX_LINES = 300;

export default function DiffView({ diff, truncated }: { diff: string; truncated?: boolean }) {
  const files = useMemo(() => parseDiff(diff), [diff]);
  const [all, setAll] = useState<Record<string, boolean>>({});
  if (!files.length) return <div className="empty">No changes.</div>;
  return (
    <div>
      {files.map((f, i) => {
        const shown = all[f.path] ? f.lines : f.lines.slice(0, MAX_LINES);
        return (
          <details className="dfile" key={f.path} open={files.length <= 4 || i === 0}>
            <summary><span>{f.path}</span><span className="plus">+{f.added}</span><span className="minus">−{f.removed}</span></summary>
            <div className="diff">
              {shown.map((l, j) => (
                <div key={j} className={`ln ${l.kind}`}><i>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</i><span>{l.text || ' '}</span></div>
              ))}
              {f.lines.length > shown.length && (
                <div className="ln hunk"><i /><button className="btn ghost" style={{ padding: '4px 10px' }} onClick={() => setAll({ ...all, [f.path]: true })}>Show {f.lines.length - shown.length} more lines</button></div>
              )}
            </div>
          </details>
        );
      })}
      {truncated && <div className="empty">The diff is very large, so only the first part is shown. Use git for the rest.</div>}
    </div>
  );
}
