import type { SystemColors } from './api';

export interface ThemeChoice { id: string; label: string; blurb: string; hex?: string; kind?: 'split' | 'term' }
/** The named themes. "terminal" means "follow my system" in the browser (a web page cannot see a terminal's colours). */
export const THEME_CHOICES: ThemeChoice[] = [
  { id: 'tandem', label: 'Tandem', blurb: 'Cool teal on near-black (default)', hex: '#2dd4bf' },
  { id: 'ember', label: 'Ember', blurb: 'Warm orange', hex: '#ff8a3d' },
  { id: 'ocean', label: 'Ocean', blurb: 'Clear blue', hex: '#4cc9f0' },
  { id: 'violet', label: 'Violet', blurb: 'Soft purple', hex: '#b69bff' },
  { id: 'forest', label: 'Forest', blurb: 'Calm green', hex: '#7bd88f' },
  { id: 'mono', label: 'Mono', blurb: 'Black, white and grey', hex: '#e8e8ec' },
  { id: 'system', label: 'System', blurb: 'Follow my computer’s light or dark setting', kind: 'split' },
];
const KNOWN = new Set([...THEME_CHOICES.map((t) => t.id), 'omarchy']);
export const isHex = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);
const VARS = ['--accent', '--bg', '--text'];

/** Put a theme on the page. Cheap and safe to call as often as you like. */
export function applyTheme(setting: string, system: SystemColors | null) {
  const el = document.documentElement;
  for (const v of VARS) el.style.removeProperty(v);
  el.removeAttribute('data-mode');
  let name = setting || 'tandem';
  const vars: Record<string, string> = {}; let mode = '';
  if (isHex(setting)) { name = 'custom'; vars['--accent'] = setting; }
  else if (setting === 'terminal') name = 'system';
  else if (setting === 'omarchy' && system) { name = 'omarchy'; Object.assign(vars, { '--accent': system.accent, '--bg': system.background, '--text': system.foreground }); mode = system.mode; }
  else if (!KNOWN.has(setting) || setting === 'omarchy') name = 'tandem';
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  if (mode) el.setAttribute('data-mode', mode);
  el.setAttribute('data-theme', name);
  try { localStorage.setItem('tandemrun.theme', JSON.stringify({ name, vars, mode })); } catch { /* private mode */ }
}

/** Runs before the page paints, so there is no flash of the wrong colours. Mirrors applyTheme using what it cached. */
export const THEME_BOOT = `try{var t=JSON.parse(localStorage.getItem('tandemrun.theme')||'null');if(t){var e=document.documentElement;e.setAttribute('data-theme',t.name);for(var k in t.vars)e.style.setProperty(k,t.vars[k]);if(t.mode)e.setAttribute('data-mode',t.mode)}}catch(_){}`;
