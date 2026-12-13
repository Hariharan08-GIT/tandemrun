#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { startDaemon } from '@foundry/daemon';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  loadRegistry, detectAll, detectSetupCmd, detectTestCmd, loadConfig, runAgent, runTask, runCalibration, setConfig, configDir, Store, SlotPool,
  PRESETS, matchingPreset, presetPatch, validateConfigPatch, benchmarksFor, EFFORTS, SKILLS,
  type AgentId, type CalibrationProgress, type FoundryConfig, type RunEvent, type Slot, type UiMode,
} from '@foundry/core';

const AGENTS: AgentId[] = ['claude', 'agy', 'codex'];

/** One place for Ctrl-C / SIGTERM: run registered cleanups, then exit. (Agents are also killed by core on exit.) */
const cleanups: (() => void | Promise<void>)[] = [];
let shuttingDown = false;
async function shutdown(code: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const fn of cleanups) { try { await fn(); } catch { /* keep going */ } }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { console.error(c.dim('\ninterrupted — stopping')); void shutdown(130); });
const c = { dim: (s: string) => `\x1b[2m${s}\x1b[0m`, b: (s: string) => `\x1b[1m${s}\x1b[0m`, ok: (s: string) => `\x1b[32m${s}\x1b[0m`, bad: (s: string) => `\x1b[31m${s}\x1b[0m` };

const HELP = `${c.b('foundry')} — one head agent coordinating Claude Code, AGY and Codex

  foundry                       start in your chosen interface (cli or web)
  foundry web [--no-open]       start the browser interface (builds it on first run)
  foundry run "<task>"          plan with the head agent and run   [--test "<cmd>"] [--repo <dir>]
  foundry agents                show detected agents and AGY account slots
  foundry pool [reset [slot]]   slot health: cooldowns, usage; reset clears them
  foundry runs                  recent runs
  foundry show <run-id>         steps and timeline of a run
  foundry ping [--all]          send a tiny test prompt to each agent (--all: every slot)
  foundry ui [cli|web]          show or switch the interface (can switch any time)
  foundry calibrate [--full] [--agent <id>]   measure each agent on small benchmark tasks (uses some quota)
  foundry scores                show the measured scores
  foundry presets               list presets  |  foundry preset <fast|balanced|thorough>  apply one
  foundry config                show settings
  foundry config <key> <value>  set one. Keys:
      head | research | build | review | autonomy | timeout | parallel | rounds | stall | calibration (on/off)
      model.<agent> | effort.<agent> | rules.global | rules.head | rules.<agent> | strength.<agent>
      (use "" to clear, e.g. foundry config model.claude "")

Tests are auto-detected (npm test, pytest, go test, cargo test, make test); pass --test "<cmd>" to override or --test "" for none.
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
  const reg = loadRegistry();
  for (const id of reg.ids()) {
    const list = (slots[id] ?? []).slice(0, all ? undefined : 1);
    if (!list.length) { console.log(`${c.bad('✘')} ${id}: not installed`); continue; }
    for (const slot of list) jobs.push((async () => {
      const r = await runAgent(reg.adapters[id]!, slot, { prompt: 'Reply with exactly: pong', cwd, mode: 'read', timeoutMs: 120_000 });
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
    case 'setup': console.log(`${e.ok ? c.ok('✔') : c.bad('✘')} dependencies ${e.ok ? 'installed' : 'failed to install (continuing)'} ${c.dim('(' + e.cmd + ')')}`); break;
    case 'planning': console.log(`${c.b('head')} (${e.head}) is planning…`); break;
    case 'plan':
      console.log(`${c.b('plan')}${e.source === 'fallback' ? c.bad(' (fallback: head gave no valid plan)') : ''}${e.note ? c.dim('  ' + e.note) : ''}`);
      for (const s of e.steps) console.log(`  ${s.id.padEnd(4)} ${s.agent.padEnd(7)} ${s.mode === 'write' ? 'WRITE' : 'read '} ${c.dim(s.goal.replace(/\s+/g, ' ').slice(0, 80))}${s.needs.length ? c.dim('  ← ' + s.needs.join(',')) : ''}`);
      break;
    case 'awaiting_approval': break;
    case 'cancelled': console.log(c.bad(`cancelled: ${e.reason}`)); break;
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
  const testCmd = test === undefined ? detectTestCmd(repo) ?? undefined : test || undefined;
  console.log(c.dim(`autonomy: ${cfg.autonomy}; tests: ${testCmd ?? 'none found'}${test === undefined && testCmd ? ' (auto-detected)' : ''}; agents work in an isolated git worktree, never on your checkout.\n`));
  const report = await runTask(cfg, { task, repoDir: repo, testCmd, setupCmd: detectSetupCmd(repo) ?? undefined }, { slots, store, onEvent: render, approve: confirm });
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
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const task = (await rl.question(c.b('What do you want built? ') + c.dim('(type :web to switch to the browser) '))).trim();
  rl.close();
  if (!task) return;
  if (task === ':web') { setConfig({ ui: 'web' }); return cmdWeb(true); }
  await cmdRun(task, process.cwd());
}

const API_PORT = 4317, WEB_PORT = 4318;
const up = async (url: string) => { try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };

async function cmdWeb(open: boolean) {
  const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
  if (!existsSync(join(webDir, 'package.json'))) { console.error(c.bad('The web interface is not installed (packages/web missing).')); process.exit(1); }
  const url = `http://localhost:${WEB_PORT}`;
  const alreadyApi = await up(`http://127.0.0.1:${API_PORT}/api/health`);
  const alreadyWeb = await up(`http://127.0.0.1:${WEB_PORT}/`);
  if (alreadyApi && alreadyWeb) { console.log(`Foundry is already running → ${c.b(url)}`); if (open) openBrowser(url); return; }
  if (alreadyApi || alreadyWeb) { console.error(c.bad(`Port ${alreadyApi ? API_PORT : WEB_PORT} is in use by something else. Stop it and try again.`)); process.exit(1); }

  const stale = webBuildState(webDir);
  if (stale !== 'fresh') {
    console.log(c.b(stale === 'missing' ? 'First run:' : 'Update found:') + ' building the interface (about 30 seconds)…');
    const b = spawnSync('npm', ['run', 'build', '-w', '@foundry/web'], { cwd: resolve(webDir, '..', '..'), stdio: 'inherit' });
    if (b.status !== 0) { console.error(c.bad('Could not build the interface.')); process.exit(1); }
  }
  const daemon = await startDaemon({ port: API_PORT, defaultRepo: process.cwd(), uiOrigins: [`http://localhost:${WEB_PORT}`, `http://127.0.0.1:${WEB_PORT}`] });
  const nextBin = createRequire(join(webDir, 'package.json')).resolve('next/dist/bin/next');
  const web = spawn(process.execPath, [nextBin, 'start', '-p', String(WEB_PORT), '-H', '127.0.0.1'], { cwd: webDir, stdio: 'ignore' });
  cleanups.push(async () => {
    const n = daemon.active.size;
    if (n) console.log(c.dim(`${n} running task${n > 1 ? 's' : ''} will be marked interrupted; their branches are kept.`));
    web.kill('SIGTERM');
    await daemon.close();
  });
  process.on('exit', () => { try { web.kill('SIGKILL'); } catch { /* already gone */ } }); // safety net if we die abruptly
  const stop = () => shutdown(0);
  web.on('exit', (code) => { if (!shuttingDown) { console.error(c.bad(`web server exited (${code})`)); void shutdown(1); } });

  for (let i = 0; i < 60 && !(await up(`http://127.0.0.1:${WEB_PORT}/`)); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await up(`http://127.0.0.1:${WEB_PORT}/`))) { console.error(c.bad('The interface did not start.')); await stop(); return; }
  console.log(`${c.ok('●')} Foundry is running → ${c.b(url)}`);
  console.log(c.dim(`  project: ${process.cwd()}\n  Tasks run while this stays open. Press Ctrl+C to stop.`));
  if (open) openBrowser(url);
  await new Promise(() => {}); // serve until a signal
}

/** The built UI is stale if any source file is newer than the build. */
function webBuildState(webDir: string): 'missing' | 'stale' | 'fresh' {
  const stamp = join(webDir, '.next', 'BUILD_ID');
  if (!existsSync(stamp)) return 'missing';
  const built = statSync(stamp).mtimeMs;
  const newest = (dir: string): number => {
    let m = 0;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.next' || e.name.startsWith('.')) continue;
      const p = join(dir, e.name);
      m = Math.max(m, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
    }
    return m;
  };
  const sources = ['app', 'components', 'lib', 'public'].filter((d) => existsSync(join(webDir, d)));
  const latest = Math.max(statSync(join(webDir, 'package.json')).mtimeMs, statSync(join(webDir, 'next.config.ts')).mtimeMs, ...sources.map((d) => newest(join(webDir, d))));
  return latest > built ? 'stale' : 'fresh';
}

function openBrowser(url: string) {
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  try { spawn(cmd, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* user can open the URL by hand */ }
}

function configPatch(key: string, value: string): Record<string, unknown> {
  const [k, sub] = key.split('.') as [string, string | undefined];
  const n = Number(value);
  switch (k) {
    case 'head': return { head: value };
    case 'research': case 'build': case 'review': return { roles: { [k]: value } };
    case 'autonomy': return { autonomy: value };
    case 'timeout': return { stageTimeoutMin: n };
    case 'parallel': return { maxParallel: n };
    case 'rounds': return { maxRounds: n };
    case 'stall': return { stallMin: n };
    case 'calibration': return { useCalibration: value === 'on' || value === 'true' };
    case 'model': case 'effort': return { agents: { [sub ?? '']: { [k]: value } } };
    case 'strength': return { strengths: { [sub ?? '']: value } };
    case 'rules': return sub === 'global' || sub === 'head' ? { instructions: { [sub]: value } } : { instructions: { byAgent: { [sub ?? '']: value } } };
    default: console.error(c.bad(`unknown key "${key}"`)); process.exit(2);
  }
}

function cmdConfig(key?: string, value?: string) {
  const cfg = loadConfig();
  if (!key) {
    console.log(JSON.stringify(cfg, null, 2) + c.dim(`\n(${configDir()}/config.json)`));
    const p = matchingPreset(cfg); console.log(c.dim(`preset: ${p ?? 'custom'}`));
    return;
  }
  if (value == null) { console.error('usage: foundry config <key> <value>'); process.exit(2); }
  const v = validateConfigPatch(configPatch(key, value), cfg);
  if (!v.ok) { console.error(c.bad(v.error)); process.exit(2); }
  console.log(JSON.stringify(setConfig(v.value), null, 2));
}

function cmdPresets() {
  const cfg = loadConfig(); const cur = matchingPreset(cfg);
  for (const [name, p] of Object.entries(PRESETS)) console.log(`${name === cur ? c.ok('●') : '○'} ${c.b(name.padEnd(9))} ${p.label} — ${c.dim(p.description)}`);
  if (!cur) console.log(c.dim('\n(your current settings are customised)'));
}
function cmdPreset(name?: string) {
  if (!name || !PRESETS[name]) { console.error(c.bad(`usage: foundry preset <${Object.keys(PRESETS).join('|')}>`)); process.exit(2); }
  setConfig(presetPatch(name, loadConfig()));
  console.log(`applied preset ${c.b(name)}`);
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
function printScores(store: Store) {
  const cfg = loadConfig();
  const scores = store.getScores(cfg.agents);
  const agentsWith = Object.keys(scores);
  if (!agentsWith.length) { console.log('No measurements yet. Run: foundry calibrate'); return; }
  console.log(c.dim('agent     ' + SKILLS.map((k) => k.padEnd(9)).join('') + 'avg time   measured with'));
  for (const a of ['claude', 'codex', 'agy']) {
    const sc = scores[a]; if (!sc) continue;
    const row = SKILLS.map((k) => (sc.skills[k] ? pct(sc.skills[k]!.score) : '–').padEnd(9)).join('');
    const vals = Object.values(sc.skills); const avg = vals.length ? Math.round(vals.reduce((x, v) => x + v.avgMs, 0) / vals.length / 1000) : 0;
    const used = [sc.model || 'default model', sc.effort ? `effort ${sc.effort}` : ''].filter(Boolean).join(', ');
    console.log(`${c.b(a.padEnd(9))} ${row}${(vals.length ? avg + 's' : '–').padEnd(11)}${c.dim(used)}${sc.stale ? c.bad('  (settings changed since — re-run calibrate)') : ''}${sc.errors ? c.bad(`  ${sc.errors} task(s) errored`) : ''}`);
  }
  console.log(c.dim(`\n${cfg.useCalibration ? 'The head is told these numbers when planning.' : 'Calibration is OFF: the head ignores these numbers (foundry config calibration on).'}`));
}

async function cmdCalibrate(full: boolean, only?: string) {
  const cfg = loadConfig();
  const slots = await slotsByAgent();
  const agents = (Object.keys(slots) as AgentId[]).filter((a) => slots[a]?.length && (!only || a === only));
  if (only && !agents.length) { console.error(c.bad(`agent "${only}" not found/installed`)); process.exit(2); }
  const tasks = benchmarksFor(full ? 'full' : 'quick');
  console.log(`Calibrating ${agents.map((a) => c.b(a)).join(', ')} on ${tasks.length} tasks each (${full ? 'full' : 'quick'}).`);
  console.log(c.dim('This runs real agent calls (a few minutes, uses some quota) in throw-away folders; your projects are not touched.\n'));
  const store = new Store();
  const ac = new AbortController();
  cleanups.push(() => ac.abort());
  let seen = 0;
  const final = await runCalibration(cfg, { mode: full ? 'full' : 'quick', agents }, {
    slots, store, signal: ac.signal,
    onProgress: (p: CalibrationProgress) => {
      for (; seen < p.outcomes.length; seen++) {
        const o = p.outcomes[seen]!;
        console.log(`${o.status === 'ok' ? (o.score >= 0.99 ? c.ok('✔') : o.score > 0 ? c.dim('◐') : c.bad('✘')) : c.bad('!')} ${o.agent.padEnd(7)} ${o.taskId.padEnd(19)} ${o.status === 'ok' ? pct(o.score).padStart(4) : 'err '} ${c.dim(`${(o.durationMs / 1000).toFixed(0)}s  ${o.detail.slice(0, 90)}`)}`);
      }
    },
  });
  console.log('');
  printScores(store);
  store.close();
  process.exit(final.cancelled ? 130 : 0);
}

function bad(v: string): never { console.error(c.bad(`invalid value "${v}"`)); process.exit(2); }

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { full: { type: 'boolean' }, agent: { type: 'string' }, ui: { type: 'string' }, 'no-open': { type: 'boolean' }, test: { type: 'string' }, repo: { type: 'string' }, all: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  const [cmd, a, b] = positionals;
  if (values.help || cmd === 'help') { console.log(HELP); return; }
  switch (cmd) {
    case undefined: case 'start': {
      const ui = (values.ui ?? loadConfig().ui) as UiMode;
      if (ui !== 'cli' && ui !== 'web') bad(String(ui));
      return ui === 'web' ? cmdWeb(!values['no-open']) : cmdStart(ui);
    }
    case 'web': return cmdWeb(!values['no-open']);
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
      console.log(`interface set to ${c.b(a)}. ` + c.dim(a === 'web' ? 'Running `foundry` now opens the browser.' : 'Running `foundry` now stays in the terminal.'));
      return;
    }
    case 'config': return cmdConfig(a, b);
    case 'presets': return cmdPresets();
    case 'preset': return cmdPreset(a);
    case 'scores': { const st = new Store(); printScores(st); st.close(); return; }
    case 'calibrate': return cmdCalibrate(!!values.full, values.agent);
    default: console.error(HELP); process.exit(2);
  }
}
main().catch((e) => { console.error(c.bad(String(e?.message ?? e))); process.exit(1); });
