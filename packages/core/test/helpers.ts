import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Adapter, AgentId, Slot } from '../src/index.ts';

export interface Behavior { acts?: string[]; actGap?: number; reply?: string; delay?: number; writes?: [string, string]; quota?: boolean; hang?: boolean; fail?: boolean }
export interface Ctx { prompt: string; mode: string; slot: Slot; model?: string; effort?: string }

/** A scriptable fake agent: the handler decides, per call, what the process does. */
export function fake(id: AgentId, handler: (c: Ctx) => Behavior): Adapter {
  return {
    id,
    meta: { label: id, efforts: ['low', 'high'], canRead: true, strengths: '' },
    detect: async () => [],
    build(slot, o) {
      const b = handler({ prompt: o.prompt, mode: o.mode, slot, model: o.model, effort: o.effort });
      const js = `
        const b = JSON.parse(process.argv[1]); const fs = require('fs');
        (async () => {
          if (b.hang) { setInterval(() => {}, 1000); return; }
          if (b.quota) { console.log(JSON.stringify({ rate: true })); process.exit(1); }
          for (const a of b.acts ?? []) { console.log(JSON.stringify({ act: a })); if (b.actGap) await new Promise((r) => setTimeout(r, b.actGap)); }
          if (b.delay) await new Promise((r) => setTimeout(r, b.delay));
          if (b.writes) fs.writeFileSync(b.writes[0], b.writes[1]);
          if (b.fail) { console.log(JSON.stringify({ done: false })); return; }
          console.log(JSON.stringify({ text: b.reply ?? 'ok' }));
          console.log(JSON.stringify({ done: true }));
        })();`;
      return { cmd: process.execPath, args: ['-e', js, JSON.stringify(b)], stdin: null };
    },
    parse(line) {
      const j = JSON.parse(line);
      if (j.rate) return [{ type: 'rate_limit', detail: 'quota' }];
      if (j.act) { const [k, ...rest] = String(j.act).split('|'); return rest.length ? [{ type: 'activity', act: k as any, label: rest.join('|') }] : [{ type: 'activity', act: 'read', label: j.act }]; }
      if (j.text) return [{ type: 'text', text: j.text }];
      return 'done' in j ? [{ type: 'done', ok: j.done }] : [];
    },
  };
}

export const slot = (id: string): Slot => ({ id, label: id, prefix: ['x'] });

export function makeRepo(): { repo: string; g: (...a: string[]) => string } {
  const repo = mkdtempSync(join(tmpdir(), 'tandemrun-repo-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(repo, 'README.md'), 'hi'); g('add', '-A'); g('commit', '-q', '-m', 'init');
  return { repo, g };
}

export const PLAN = (steps: object[]) => JSON.stringify({ note: 'n', steps });
export const step = (id: string, agent: string, mode: string, needs: string[] = [], goal = `do ${id}`) => ({ id, agent, mode, goal, needs });

/** A brand-new project: a git repo whose only commit has no files (what "Set it up for me" creates in an empty folder). */
export function makeEmptyRepo(): { repo: string; g: (...a: string[]) => string } {
  const repo = mkdtempSync(join(tmpdir(), 'tandemrun-new-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  g('commit', '-q', '--allow-empty', '-m', 'Initial commit');
  return { repo, g };
}
