#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  adapters, detectAll, loadConfig, runAgent, runPipeline, setConfig, configDir,
  type AgentId, type FoundryConfig, type Slot, type UiMode,
} from '@foundry/core';

const AGENTS: AgentId[] = ['claude', 'agy', 'codex'];
const c = { dim: (s: string) => `\x1b[2m${s}\x1b[0m`, b: (s: string) => `\x1b[1m${s}\x1b[0m`, ok: (s: string) => `\x1b[32m${s}\x1b[0m`, bad: (s: string) => `\x1b[31m${s}\x1b[0m` };

const HELP = `${c.b('foundry')} — one head agent coordinating Claude Code, AGY and Codex

  foundry                       start in your chosen interface (cli or web)
  foundry run "<task>"          run the pipeline once   [--test "<cmd>"] [--repo <dir>]
  foundry agents                show detected agents and AGY account slots
  foundry ping [--all]          send a tiny test prompt to each agent (--all: every slot)
  foundry ui [cli|web]          show or switch the interface (can switch any time)
  foundry config                show settings
  foundry config <key> <value>  keys: head, research, build, review, autonomy, timeout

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

async function cmdRun(task: string, repo: string, test?: string) {
  const cfg = loadConfig();
  const slots = await slotsByAgent();
  const missing = [...new Set([cfg.roles.research, cfg.roles.build, cfg.roles.review])].filter((a) => !(slots[a]?.length));
  if (missing.length) { console.error(c.bad(`Missing agents: ${missing.join(', ')}. Run "foundry agents" or change roles with "foundry config".`)); process.exit(2); }
  console.log(c.dim(`autonomy: ${cfg.autonomy}; agents work in an isolated git worktree with sandboxed tools, never on your checkout.\n`));
  const report = await runPipeline(cfg, { task, repoDir: repo, testCmd: test }, { slots, log: (l) => console.log(l) });
  console.log(`\n${report.ok ? c.ok('RESULT: ready for your review') : c.bad('RESULT: needs attention')}`);
  for (const s of report.stages) console.log(`  ${s.ok ? c.ok('✔') : c.bad('✘')} ${s.name.padEnd(9)} ${s.agent}  ${c.dim(s.summary.split('\n')[0]!.slice(0, 90))}`);
  console.log(`\n  files changed: ${report.changedFiles.join(', ') || '(none)'}`);
  console.log(`  branch:        ${report.branch}`);
  console.log(`  review it:     git diff ${report.branch}~1 ${report.branch}   (merge: git merge ${report.branch})`);
  console.log(`  run log:       ${report.runDir}`);
  process.exit(report.ok ? 0 : 1);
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
main().catch((e) => { console.error(c.bad(String(e?.message ?? e))); process.exit(1); });
