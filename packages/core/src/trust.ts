import { realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { loadConfig, setConfig, type TandemrunConfig } from './config.ts';

const canon = (p: string) => { try { return realpathSync(resolve(p)); } catch { return resolve(p); } };

/** Is this folder (or a folder above it) one you have trusted? Always true when the check is switched off. */
export function isTrusted(dir: string, cfg: TandemrunConfig = loadConfig()): boolean {
  if (!cfg.requireTrust) return true;
  const d = canon(dir);
  return cfg.trusted.some((t) => { const c = canon(t); return d === c || d.startsWith(c.endsWith(sep) ? c : c + sep); });
}
export function trustFolder(dir: string): void {
  const cfg = loadConfig(); const d = canon(dir);
  if (!cfg.trusted.includes(d)) setConfig({ trusted: [...cfg.trusted, d] });
}
export function untrustFolder(dir: string): void {
  const d = canon(dir); setConfig({ trusted: loadConfig().trusted.filter((t) => canon(t) !== d) });
}
