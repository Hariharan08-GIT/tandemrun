import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** One colour theme. Used by the terminal; the browser has the same names in its stylesheet. */
export interface Theme {
  name: string; label: string; blurb: string;
  accent: string; good: string; bad: string; warn: string; gray: string;
  claude: string; codex: string; agy: string;
  /** Wordmark gradient, left to right. */
  from: string; to: string;
  /** true = use the terminal's own 16 colours instead of fixed ones (so it follows whatever theme the terminal has). */
  ansi?: boolean;
}

const base = { good: '#5fd39a', bad: '#ff6b6b', warn: '#f5b942', gray: '#8a8a94', claude: '#f08c68', codex: '#5fb4ff', agy: '#b69bff' };
export const THEMES: Record<string, Theme> = {
  tandem: { name: 'tandem', label: 'Tandem', blurb: 'The default: cool teal on near-black', ...base, accent: '#2dd4bf', from: '#2dd4bf', to: '#a7f3d0' },
  ember: { name: 'ember', label: 'Ember', blurb: 'Warm orange', ...base, accent: '#ff8a3d', from: '#ff7a2e', to: '#ffd08a' },
  ocean: { name: 'ocean', label: 'Ocean', blurb: 'Clear blue', ...base, accent: '#4cc9f0', from: '#3a86ff', to: '#9be3ff' },
  violet: { name: 'violet', label: 'Violet', blurb: 'Soft purple', ...base, agy: '#7dd3fc', accent: '#b69bff', from: '#8b5cf6', to: '#e0c3ff' },
  forest: { name: 'forest', label: 'Forest', blurb: 'Calm green', ...base, good: '#9be37b', accent: '#7bd88f', from: '#34d399', to: '#d9f99d' },
  mono: { name: 'mono', label: 'Mono', blurb: 'Black, white and grey', ...base, accent: '#e8e8ec', from: '#9a9aa4', to: '#ffffff' },
  // The terminal's own palette: nothing is hard-coded, so it matches whatever theme your terminal uses.
  terminal: { name: 'terminal', label: 'Terminal colours', blurb: 'Use your terminal’s own colours (follows its theme)', ansi: true, accent: '94', good: '32', bad: '31', warn: '33', gray: '90', claude: '33', codex: '36', agy: '35', from: '94', to: '96' },
};
export const THEME_NAMES = Object.keys(THEMES);

/** Valid values for the `theme` setting. */
export function isValidTheme(v: string): boolean {
  return v === '' || v in THEMES || v === 'system' || v === 'omarchy' || /^#[0-9a-fA-F]{6}$/.test(v);
}

/** Colours of the current Omarchy theme, if this machine runs Omarchy (or a derivative that keeps the same file). */
export interface SystemColors { source: string; name: string; mode: 'dark' | 'light'; accent: string; background: string; foreground: string; muted: string; palette: Record<string, string> }
export function readOmarchyTheme(home = homedir()): SystemColors | null {
  const dirs = [join(home, '.local', 'state', 'omarchy', 'current'), join(home, '.config', 'omarchy', 'current')];
  for (const d of dirs) {
    const file = join(d, 'theme', 'colors.toml');
    if (!existsSync(file)) continue;
    try {
      const kv: Record<string, string> = {};
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        const m = /^\s*([a-z_]+)\s*=\s*"([^"]*)"/.exec(line);
        if (m) kv[m[1]!] = m[2]!;
      }
      const hex = (v?: string) => (v && /^#[0-9a-fA-F]{6}$/.test(v) ? v : null);
      const accent = hex(kv.accent), background = hex(kv.background), foreground = hex(kv.foreground);
      if (!accent || !background || !foreground) continue;
      let name = 'omarchy'; try { name = readFileSync(join(d, 'theme.name'), 'utf8').trim() || name; } catch { /* unnamed */ }
      const palette: Record<string, string> = {};
      for (const k of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'orange']) { const v = hex(kv[k]); if (v) palette[k] = v; }
      return { source: 'omarchy', name, mode: kv.mode === 'light' ? 'light' : 'dark', accent, background, foreground, muted: hex(kv.muted) ?? '#8a8a94', palette };
    } catch { /* unreadable: ignore */ }
  }
  return null;
}

const lighten = (hex: string, t: number) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) + (255 - parseInt(hex.slice(i, i + 2), 16)) * t).toString(16).padStart(2, '0')).join('');

/** Turn a setting into a concrete theme. Unknown or unavailable choices fall back to the default. */
export function resolveTheme(setting: string, system: SystemColors | null = readOmarchyTheme()): Theme {
  if (setting in THEMES) return THEMES[setting]!;
  if (/^#[0-9a-fA-F]{6}$/.test(setting)) return { ...THEMES.tandem!, name: setting, label: 'Custom', blurb: setting, accent: setting, from: setting, to: lighten(setting, 0.55) };
  if (setting === 'omarchy' && system) {
    const p = system.palette;
    return { ...THEMES.tandem!, name: 'omarchy', label: `Omarchy · ${system.name}`, blurb: 'Matches your Omarchy theme', accent: system.accent, from: system.accent, to: lighten(system.accent, 0.55),
      good: p.green ?? base.good, bad: p.red ?? base.bad, warn: p.yellow ?? base.warn, gray: system.muted, claude: p.orange ?? base.claude, codex: p.blue ?? base.codex, agy: p.magenta ?? base.agy };
  }
  if (setting === 'system') return THEMES.terminal!;   // in a terminal, "follow the system" means following the terminal
  return THEMES.tandem!;
}
