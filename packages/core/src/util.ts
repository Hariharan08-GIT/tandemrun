import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';

/** Resolve an executable on PATH without spawning anything. */
export function which(bin: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, bin);
    try { accessSync(p, constants.X_OK); return p; } catch { /* keep looking */ }
  }
  return null;
}

export function tryJson(line: string): Record<string, any> | null {
  const s = line.trim();
  if (!s.startsWith('{')) return null;
  try { return JSON.parse(s); } catch { return null; }
}

export const RATE_LIMIT_RE = /rate.?limit|quota|resource.?exhausted|\b429\b|too many requests|usage limit/i;
export const AUTH_RE = /verify your account|sign.?in|log.?in required|not logged in|unauthenticated|re-?authenticate/i;
