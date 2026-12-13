#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  adapters, detectAll, loadConfig, runAgent, runTask, setConfig, configDir, Store, SlotPool,
  type AgentId, type FoundryConfig, type RunEvent, type Slot, type UiMode,
} from '@foundry/core';

const AGENTS: AgentId[] = ['claude', 'agy', 'codex'];
const c = { dim: (s: string) => `\x1b[2m${s}\x1b[0m`, b: (s: string) => `\x1b[1m${s}\x1b[0m`, ok: (s: string) => `\x1b[32m${s}\x1b[0m`, bad: (s: string) => `\x1b[31m${s}\x1b[0m` };

const HELP = `${c.b('foundry')} — one head agent coordinating Claude Code, AGY and Codex

  foundry                       start in your chosen interface (cli or web)
  foundry run "<task>"          plan with the head agent and run   [--test "<cmd>"] [--repo <dir>]
  foundry agents                show detected agents and AGY account slots
  foundry pool [reset [slot]]   slot health: cooldowns, usage; reset clears them
  foundry runs                  recent runs
  foundry show <run-id>         steps and timeline of a run
  foundry ping [--all]          send a tiny test prompt to each agent (--all: every slot)
  foundry ui [cli|web]          show or switch the interface (can switch any time)
  foundry config                show settings
  foundry config <key> <value>  keys: head, research, build, review, autonomy, timeout, parallel, rounds, stall

Flags: --ui cli|web  override the interface for this run only`;

async function slotsByAgent(): Promise<Partial<Record<AgentId, Slot[]>>> {
  const out: Partial<Record<AgentId, Slot[]>> = {};
  for (const d of await detectAll()) out[d.agent] = d.slots;
  return out;
}

async function cmdAgents() {
  const cfg = loadConfig();
  for (const d of await detectAll()) {
    const role = [d.agent === cfg.head ? 'HEAD' : '', ...Object.entries(cfg.roles).filter(([, a]) => a === d.agent).map(([r]) => r)].filter(Boolean).join(', ');
    console.log(`${d.slots.length ? c.ok('●') : c.bad('○')} ${c.b(d.agent)}  ${c.dim(role)}`);
    if (!d.slots.length) console.log(c.dim('    not installed'));
    for (const s of d.slots) console.log(`    ${s.id.padEnd(8)} ${c.dim(s.label)}`);
  }
}

async function cmdPing(all: boolean) {
  const slots = await slotsByAgent();
  const cwd = mkdtempSync(join(tmpdir(), 'foundry-ping-'));
  const jobs: Promise<void>[] = [];
  for (const id of AGENTS) {
    const list = (slots[id] ?? []).slice(0, all ? undefined : 1);
    if (!list.length) { console.log(`${c.bad('✘')} ${id}: not installed`); continue; }
    for (const slot of list) jobs.push((async () => {
      const r = await runAgent(adapters[id], slot, { prompt: 'Reply with exactly: pong', cwd, mode: 'read', timeoutMs: 120_000 });
      const why = r.rateLimited ? 'out of quota' : r.events.find((e) => e.type === 'error') ? (r.events.find((e) => e.type === 'error') as any).message : r.stderrTail.trim().split('\n').pop();
      console.log(`${r.ok ? c.ok('✔') : c.bad('✘')} ${slot.id.padEnd(8)} ${(r.durationMs / 1000).toFixed(1)}s  ${r.ok ? c.dim(r.text.slice(0, 40)) : c.bad(String(why ?? 'failed').slice(0, 100))}`);
    })());
  }
  await Promise.all(jobs);
}

const fmtS = (ms: number) => (ms / 1000).toFixed(1) + 's';

function render(e: RunEvent): void {
  switch (e.kind) {
    case 'run_started': console.log(c.dim(`run ${e.runId}  branch ${e.branch}`)); break;
    case 'planning': console.log(`${c.b('head')} (${e.head}) is planning…`); break;
    case 'plan':
      console.log(`${c.b('plan')}${e.source === 'fallback' ? c.bad(' (fallback: head gave no valid plan)') : ''}${e.note ? c.dim('  ' + e.note) : ''}`);
      for (const s of e.steps) console.log(`  ${s.id.padEnd(4)} ${s.agent.padEnd(7)} ${s.mode === 'write' ? 'WRITE' : 'read '} ${c.dim(s.goal.replace(/\s+/g, ' ').slice(0, 80))}${s.needs.length ? c.dim('  ← ' + s.needs.join(',')) : ''}`);
      break;
    case 'awaiting_approval': break;
    case 'cancelled': console.log(c.bad('cancelled — nothing was run')); break;
    case 'step_waiting': console.log(c.dim(`  ${e.id}: waiting for a free ${e.agent} slot…`)); break;
    case 'step_started': console.log(`▶ ${e.id} → ${e.slot}${e.mode === 'write' ? c.dim(' (editing in worktree)') : ''}`); break;
    case 'step_failover': console.log(c.dim(`  ${e.id}: ${e.from} ${e.reason}, trying the next account…`)); break;
    case 'step_heartbeat': console.log(c.dim(`  … ${e.id} (${e.agent}) working ${e.elapsedSec}s${e.idleSec > 60 ? `, quiet for ${e.idleSec}s` : ''}`)); break;
    case 'step_finished':
      console.log(`${e.ok ? c.ok('✔') : c.bad('✘')} ${e.id} ${e.status} (${fmtS(e.durationMs)})${e.ok ? '' : c.dim('  ' + e.summary.split('\n')[0]!.slice(0, 100))}`); break;
    case 'verify': console.log(`${e.ok ? c.ok('✔') : c.bad('✘')} tests ${e.ok ? 'passed' : 'FAILED'} ${c.dim('(' + e.cmd + ')')}`); break;
    case 'deciding': console.log(`${c.b('head')} is deciding what to do next…`); break;
    case 'decision': console.log(`${c.b('head')} → ${e.action}${e.by === 'kernel' ? c.dim(' (clean run)') : ''}: ${c.dim(e.reason.slice(0, 120))}`); break;
    case 'run_finished': break;
  }
}

async function confirm(plan: { steps: unknown[] }): Promise<boolean> {
  if (!process.stdin.isTTY) { console.log(c.bad('autonomy is "approve" but there is no terminal to ask; declining.')); return false; }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`\nRun this plan (${plan.steps.length} steps)? [y/N] `)).trim().toLowerCase();
  rl.close();
  return a === 'y' || a === 'yes';
}

async function cmdRun(task: string, repo: string, test?: string) {
  const cfg = loadConfig();
  const slots = await slotsByAgent();
  if (!Object.values(slots).some((l) => l?.length)) { console.error(c.bad('No agents found. Run "foundry agents".')); process.exit(2); }
  const store = new Store();
  console.log(c.dim(`autonomy: ${cfg.autonomy}; agents work in an isolated git worktree with sandboxed tools, never on your checkout.\n`));
  const report = await runTask(cfg, { task, repoDir: repo, testCmd: test }, { slots, store, onEvent: render, approve: confirm });
  console.log(`\n${report.ok ? c.ok('RESULT: ready for your review') : c.bad('RESULT: needs attention')}  ${c.dim(report.reason)}`);
  for (const s of report.steps) console.log(`  ${s.status === 'done' ? c.ok('✔') : c.bad('✘')} ${s.id.padEnd(4)} ${(s.slot ?? s.agent).padEnd(8)} ${s.mode === 'write' ? 'write' : 'read '} ${c.dim(s.summary.split('\n')[0]!.slice(0, 80))}`);
  if (!report.cancelled) {
    console.log(`\n  files changed: ${report.changedFiles.join(', ') || '(none)'}`);
    console.log(`  branch:        ${report.branch}   (one commit per write step)`);
    console.log(`  review it:     git diff ${report.base.slice(0, 8)} ${report.branch}`);
    console.log(`  merge it:      git merge ${report.branch}`);
  }
  console.log(`  details:       foundry show ${report.id}`);
  store.close();
  process.exit(report.ok ? 0 : 1);
}

function cmdRuns() {
  const store = new Store();
  const runs = store.listRuns(15);
  if (!runs.length) console.log('no runs yet');
  for (const r of runs) {
    const icon = r.status === 'done' ? c.ok('✔') : r.status === 'running' ? '…' : c.bad('✘');
    console.log(`${icon} ${r.id}  ${r.status.padEnd(11)} ${c.dim(new Date(r.startedAt).toLocaleString())}  ${r.task.slice(0, 60)}`);
  }
  store.close();
}

function cmdShow(idArg?: string) {
  const store = new Store();
  const run = store.getRun(idArg ?? '');
  if (!run) { console.error(c.bad('run not found (see: foundry runs)')); process.exit(2); }
  console.log(`${c.b(run.id)}  ${run.status}  ${c.dim(run.branch)}\n${run.task}\n`);
  for (const s of store.listSteps(run.id)) console.log(`  ${s.id.padEnd(4)} ${(s.slot ?? s.agent).padEnd(8)} ${s.status.padEnd(8)} ${c.dim(s.summary.split('\n')[0]!.slice(0, 90))}`);
  console.log(c.dim('\ntimeline:'));
  const t0 = run.startedAt;
  for (const e of store.listEvents(run.id)) {
    if (e.kind === 'step_heartbeat') continue;
    const d = e.data;
    console.log(c.dim(`  +${((e.t - t0) / 1000).toFixed(1).padStart(6)}s `) + e.kind + c.dim(d.id ? ' ' + d.id : d.action ? ' ' + d.action : ''));
  }
  store.close();
}

async function cmdPool(sub?: string, slotId?: string) {
  const store = new Store();
  const pool = new SlotPool(await slotsByAgent(), store);
  if (sub === 'reset') { pool.reset(slotId); console.log(slotId ? `reset ${slotId}` : 'reset all slots'); store.close(); return; }
  for (const { slot, state } of pool.status()) {
    const cool = state.cooldownUntil > Date.now();
    const why = !cool ? c.ok('ready') : state.reason === 'login' ? c.bad('needs login') : c.bad(`cooling ${Math.ceil((state.cooldownUntil - Date.now()) / 60000)}m (quota)`);
    console.log(`  ${slot.id.padEnd(9)} ${why.padEnd(cool ? 28 : 16)} ${c.dim(`used ${state.uses}×  ${slot.label}`)}`);
  }
  store.close();
}

async function cmdStart(ui: UiMode) {
  if (ui === 'web') {
    console.log(c.b('Browser mode') + ' is planned for Phase 2 and is not built yet. Your setting is saved; using the terminal for now.\n');
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const task = (await rl.question(c.b('What do you want built? '))).trim();
  rl.close();
  if (!task) return;
  await cmdRun(task, process.cwd());
}

function cmdConfig(key?: string, value?: string) {
  const cfg = loadConfig();
  if (!key) { console.log(JSON.stringify(cfg, null, 2) + c.dim(`\n(${configDir()}/config.json)`)); return; }
  if (value == null) { console.error('usage: foundry config <key> <value>'); process.exit(2); }
  const isAgent = (v: string): v is AgentId => (AGENTS as string[]).includes(v);
  const next: Partial<FoundryConfig> = {};
  switch (key) {
    case 'head': if (!isAgent(value)) bad(value); else next.head = value; break;
    case 'research': case 'build': case 'review':
      if (!isAgent(value)) bad(value); else next.roles = { ...cfg.roles, [key]: value }; break;
    case 'autonomy': if (value !== 'unattended' && value !== 'approve') bad(value); else next.autonomy = value; break;
    case 'timeout': if (!(Number(value) > 0)) bad(value); else next.stageTimeoutMin = Number(value); break;
    case 'parallel': if (!(Number(value) >= 1)) bad(value); else next.maxParallel = Math.floor(Number(value)); break;
    case 'rounds': if (!(Number(value) >= 0)) bad(value); else next.maxRounds = Math.floor(Number(value)); break;
    case 'stall': if (!(Number(value) > 0)) bad(value); else next.stallMin = Number(value); break;
    default: console.error(`unknown key "${key}"`); process.exit(2);
  }
  console.log(JSON.stringify(setConfig(next), null, 2));
}
function bad(v: string): never { console.error(c.bad(`invalid value "${v}"`)); process.exit(2); }

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { ui: { type: 'string' }, test: { type: 'string' }, repo: { type: 'string' }, all: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  const [cmd, a, b] = positionals;
  if (values.help || cmd === 'help') { console.log(HELP); return; }
  switch (cmd) {
    case undefined: case 'start': {
      const ui = (values.ui ?? loadConfig().ui) as UiMode;
      if (ui !== 'cli' && ui !== 'web') bad(String(ui));
      return cmdStart(ui);
    }
    case 'run': if (!a) { console.error('usage: foundry run "<task>"'); process.exit(2); }
      return cmdRun(a, resolve(values.repo ?? process.cwd()), values.test);
    case 'agents': return cmdAgents();
    case 'pool': return cmdPool(a, b);
    case 'runs': return cmdRuns();
    case 'show': return cmdShow(a);
    case 'ping': return cmdPing(!!values.all);
    case 'ui': {
      if (!a) { console.log(`interface: ${c.b(loadConfig().ui)}   (switch: foundry ui cli | foundry ui web)`); return; }
      if (a !== 'cli' && a !== 'web') bad(a);
      setConfig({ ui: a });
      console.log(`interface set to ${c.b(a)}.` + (a === 'web' ? c.dim(' (browser mode lands in Phase 2)') : ''));
      return;
    }
    case 'config': return cmdConfig(a, b);
    default: console.error(HELP); process.exit(2);
  }
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { console.error(c.dim('\ninterrupted — stopping agents')); process.exit(130); });
main().catch((e) => { console.error(c.bad(String(e?.message ?? e))); process.exit(1); });
