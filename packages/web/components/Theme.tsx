'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type SystemColors } from '../lib/api';
import { THEME_CHOICES, applyTheme, isHex } from '../lib/theme';

interface Ctx { theme: string; system: SystemColors | null; set(setting: string, save?: boolean): void }
const C = createContext<Ctx>({ theme: '', system: null, set() {} });
export const useTheme = () => useContext(C);

/** Keeps the page's colours in step with the saved choice (shared with the terminal) and the machine's theme. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(''); const [system, setSystem] = useState<SystemColors | null>(null);
  const sys = useRef<SystemColors | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.theme().then((t) => { if (!alive) return; sys.current = t.system; setSystem(t.system); setTheme(t.theme); applyTheme(t.theme, t.system); }, () => {});
    load(); const i = setInterval(load, 15_000);   // picks up a theme switched in the terminal, or a new Omarchy theme
    return () => { alive = false; clearInterval(i); };
  }, []);
  const set = useCallback((setting: string, save = true) => {
    setTheme(setting); applyTheme(setting, sys.current);
    if (save) api.setConfig({ theme: setting }).catch(() => {});
  }, []);
  return <C.Provider value={{ theme, system, set }}>{children}</C.Provider>;
}

const swatchStyle = (hex?: string) => (hex ? ({ '--c': hex } as React.CSSProperties) : undefined);

/** Every theme as a row of buttons: used in the header menu and in the welcome card. */
export function ThemeOptions({ onPick }: { onPick?: () => void }) {
  const { theme, system, set } = useTheme();
  const cur = theme || 'tandem';
  const pick = (id: string) => { set(id); onPick?.(); };
  const [hex, setHex] = useState(isHex(cur) ? cur : '#2dd4bf');
  return (
    <>
      {THEME_CHOICES.map((t) => (
        <button key={t.id} className="opt" aria-pressed={cur === t.id || (t.id === 'system' && cur === 'terminal')} onClick={() => pick(t.id)}>
          <span className={`sw ${t.kind ?? ''}`} style={swatchStyle(t.hex)} aria-hidden="true" /><span>{t.label}<small>{t.blurb}</small></span>
        </button>
      ))}
      {system && (
        <button className="opt" aria-pressed={cur === 'omarchy'} onClick={() => pick('omarchy')}>
          <span className="sw" style={swatchStyle(system.accent)} aria-hidden="true" /><span>Omarchy · {system.name}<small>Matches your Omarchy theme</small></span>
        </button>
      )}
      <label className="opt" style={{ cursor: 'pointer' }}>
        <input type="color" value={hex} aria-label="Custom accent colour" style={{ width: 22, height: 22, padding: 0, border: 0, background: 'none' }}
          onChange={(e) => { setHex(e.target.value); set(e.target.value); }} />
        <span>Custom colour<small>Pick any accent</small></span>
      </label>
    </>
  );
}

/** The header's theme menu. */
export function ThemeMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  const { theme } = useTheme(); const cur = THEME_CHOICES.find((t) => t.id === (theme || 'tandem'));
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape' && ref.current?.open) { ref.current.open = false; ref.current.querySelector('summary')?.focus(); } };
    const away = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener('keydown', close); document.addEventListener('mousedown', away);
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('mousedown', away); };
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary aria-label="Change colour theme"><span className={`sw ${cur?.kind ?? ''}`} style={swatchStyle(cur?.hex ?? (isHex(theme) ? theme : undefined))} aria-hidden="true" />Theme</summary>
      <div className="pop" role="group" aria-label="Colour theme"><ThemeOptions onPick={() => { if (ref.current) ref.current.open = false; }} /></div>
    </details>
  );
}
