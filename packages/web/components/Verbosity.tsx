'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { VERBOSITY_LEVELS, type Verbosity } from '../lib/derive';

const Ctx = createContext<{ level: Verbosity; set: (v: Verbosity) => void }>({ level: 'detailed', set: () => {} });
export const useVerbosity = () => useContext(Ctx);

/** How much of the agents' work to show. Shared with the terminal: it is the same saved setting. */
export function VerbosityProvider({ children }: { children: ReactNode }) {
  const [level, setLevel] = useState<Verbosity>('detailed');
  useEffect(() => { api.state().then((s) => { if (s.config.verbosity) setLevel(s.config.verbosity); }).catch(() => {}); }, []);
  const set = useCallback((v: Verbosity) => { setLevel(v); api.setConfig({ verbosity: v }).catch(() => {}); }, []);
  return <Ctx.Provider value={{ level, set }}>{children}</Ctx.Provider>;
}

/** Four-way switch: Quiet · Normal · Detailed · Everything. */
export function VerbosityControl() {
  const { level, set } = useVerbosity();
  const cur = VERBOSITY_LEVELS.find((l) => l.id === level)!;
  return (
    <div className="verb">
      <span className="lbl" id="verb-l">How much to show</span>
      <div className="seg" role="group" aria-labelledby="verb-l">
        {VERBOSITY_LEVELS.map((l) => <button key={l.id} className={level === l.id ? 'on' : ''} aria-pressed={level === l.id} onClick={() => set(l.id)} title={l.hint}>{l.label}</button>)}
      </div>
      <small className="faint" aria-live="polite">{cur.hint}</small>
    </div>
  );
}
