import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configDir, dataDir } from './config.ts';
import { pluginDir, type Registry } from './registry.ts';
import { runAgent } from './runner.ts';
import type { Store } from './store.ts';
import type { AgentId, Slot } from './types.ts';
import { which } from './util.ts';

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'info';
export interface Check { id: string; status: CheckStatus; title: string; detail: string; fix?: string }

export interface DoctorInput { registry: Registry; slots: Partial<Record<AgentId, Slot[]>>; store?: Store }

/** Everything a new user needs to know before their first run, with a concrete fix for each problem. */
/** Where to get each built-in agent, shown when one is missing. */
const INSTALL_HINT: Record<string, string> = {
  claude: 'Optional. npm install -g @anthropic-ai/claude-code, then run `claude` once to sign in.',
  codex: 'Optional. npm install -g @openai/codex, then run `codex` once to sign in.',
  agy: 'Optional. Install AGY (add the agy-account wrapper to use several accounts), then run it once to sign in.',
};

export function runDoctor(input: DoctorInput): { checks: Check[]; ready: boolean } {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const reg = input.registry;

  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 24 ? { id: 'node', status: 'ok', title: 'Node.js', detail: `v${process.versions.node}` }
    : { id: 'node', status: 'fail', title: 'Node.js is too old', detail: `v${process.versions.node}; Tandemrun needs 24 or newer`, fix: 'Install Node 24+ (for example with mise, nvm or the official installer).' });

  try {
    const v = execFileSync('git', ['--version'], { encoding: 'utf8' }).trim();
    const m = /(\d+)\.(\d+)/.exec(v); const ok = m ? Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 17) : true;
    add(ok ? { id: 'git', status: 'ok', title: 'git', detail: v } : { id: 'git', status: 'warn', title: 'git is old', detail: v, fix: 'Upgrade to git 2.17 or newer (worktrees).' });
  } catch { add({ id: 'git', status: 'fail', title: 'git is not installed', detail: 'Tandemrun gives every run its own git worktree.', fix: 'Install git: https://git-scm.com/downloads' }); }

  if (process.platform === 'win32') add({ id: 'platform', status: 'warn', title: 'Windows is untested', detail: 'Tandemrun is built and tested on Linux; macOS should work but is not tested either.', fix: 'Use WSL2 for now.' });
  else if (process.platform === 'darwin') add({ id: 'platform', status: 'info', title: 'macOS', detail: 'Supported in principle (no Linux-only calls), but not yet tested on a Mac.' });

  const ids = reg.ids();
  const installed = ids.filter((a) => (input.slots[a]?.length ?? 0) > 0);
  for (const id of ids) {
    const a = reg.adapters[id]!; const n = input.slots[id]?.length ?? 0;
    add(n ? { id: `agent:${id}`, status: 'ok', title: `${a.meta.label}${a.meta.custom ? ' (custom)' : ''}`, detail: n > 1 ? `${n} accounts` : 'installed' }
      : { id: `agent:${id}`, status: a.meta.custom ? 'warn' : 'info', title: `${a.meta.label}${a.meta.custom ? ' (custom)' : ''} not found`, detail: 'Not installed (or not on PATH).', fix: a.meta.custom ? `Check that "${id}.json" has the right "detect" executable.` : (INSTALL_HINT[id] ?? 'Optional. Install it to add it to your team.') });
  }
  for (const e of reg.errors) add({ id: `plugin:${e.file}`, status: 'warn', title: `Custom agent file ignored: ${e.file}`, detail: e.error, fix: `Edit ${join(pluginDir(), e.file)} or remove it (tandemrun agent remove).` });

  if (!installed.length) add({ id: 'agents', status: 'fail', title: 'No coding agents found', detail: 'Tandemrun coordinates agents you already have.', fix: 'Install at least one and sign in once by running it: Claude Code (npm install -g @anthropic-ai/claude-code), Codex (npm install -g @openai/codex) or AGY. Or describe your own agent in a JSON file (docs/agents.md). Tandemrun notices new installs by itself.' });
  else if (!installed.some((a) => reg.adapters[a]!.meta.canRead)) add({ id: 'head', status: 'fail', title: 'No agent can plan', detail: 'The planner runs read-only, and every installed agent is edit-only.', fix: 'Install an agent that supports a read-only mode.' });
  else if (installed.length === 1) add({ id: 'team', status: 'info', title: 'A team of one', detail: 'It works with a single agent; adding a second lets them cross-check each other.' });

  try {
    const d = join(dataDir(), '.doctor'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 't'), 'x'); rmSync(d, { recursive: true, force: true });
    add({ id: 'data', status: 'ok', title: 'Storage', detail: dataDir() });
  } catch (e) { add({ id: 'data', status: 'fail', title: 'Cannot write Tandemrun’s data folder', detail: `${dataDir()}: ${(e as Error).message}`, fix: 'Fix the folder permissions or set TANDEMRUN_DATA to a writable path.' }); }

  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  if (!which(opener)) add({ id: 'opener', status: 'info', title: 'Cannot open a browser automatically', detail: `${opener} not found`, fix: 'Open the printed URL yourself.' });

  if (input.store) {
    const bad = input.store.allSlots().filter((s) => s.cooldownUntil > Date.now());
    for (const s of bad) add({ id: `slot:${s.slotId}`, status: 'warn', title: `${s.slotId} is ${s.reason === 'login' ? 'logged out' : 'out of quota'}`, detail: s.reason === 'login' ? 'It needs you to sign in again.' : `Cooling down until ${new Date(s.cooldownUntil).toLocaleTimeString()}.`, fix: s.reason === 'login' ? `Run the agent once to sign in, then "tandemrun pool reset ${s.slotId}".` : 'Wait, or retry now in Advanced → Accounts.' });
    if (installed.length && !Object.keys(input.store.getScores()).length) add({ id: 'calibration', status: 'info', title: 'Not calibrated yet', detail: 'Tandemrun has not measured what your agents are good at.', fix: 'Optional: tandemrun calibrate (or Advanced → Calibration).' });
  }
  add({ id: 'config', status: 'info', title: 'Settings', detail: `${configDir()}/config.json  ·  custom agents: ${pluginDir()}` });
  return { checks, ready: !checks.some((c) => c.status === 'fail') };
}

export interface PingResult { agent: AgentId; slot: string; label: string; ok: boolean; ms: number; detail: string }

/** Send one tiny prompt to each agent (optionally every account) to prove it is logged in and answering. */
export async function pingAgents(reg: Registry, slots: Partial<Record<AgentId, Slot[]>>, opts: { all?: boolean; only?: AgentId } = {}): Promise<PingResult[]> {
  const cwd = join(tmpdir(), `tandemrun-ping-${process.pid}-${Date.now()}`);
  mkdirSync(cwd, { recursive: true });
  const jobs: Promise<PingResult>[] = [];
  for (const id of reg.ids()) {
    if (opts.only && id !== opts.only) continue;
    const a = reg.adapters[id]!;
    for (const slot of (slots[id] ?? []).slice(0, opts.all ? undefined : 1)) jobs.push((async () => {
      const r = await runAgent(a, slot, { prompt: 'Reply with exactly: pong', cwd, mode: a.meta.canRead ? 'read' : 'write', timeoutMs: 120_000 });
      const err = r.events.find((e) => e.type === 'error') as { message: string } | undefined;
      const detail = r.ok ? r.text.slice(0, 40) : r.rateLimited ? 'out of quota' : (err?.message ?? r.stderrTail.trim().split('\n').pop() ?? 'no answer').slice(0, 120);
      return { agent: id, slot: slot.id, label: slot.label, ok: r.ok, ms: r.durationMs, detail };
    })());
  }
  const out = await Promise.all(jobs);
  try { rmSync(cwd, { recursive: true, force: true }); } catch { /* temp */ }
  return out;
}
