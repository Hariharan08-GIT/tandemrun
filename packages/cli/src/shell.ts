import { createInterface, type Interface } from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { configDir, detectAll, detectTestCmd, loadConfig, matchingPreset, PRESETS, repoStatus, Store } from '@tandemrun/core';
import { agentc, box, c, clip, cols, logo, sessionHints, spin, tilde, vlen } from './ui.ts';

type Paint = typeof c;
interface RunReportLite { id: string; branch: string; base: string; ok: boolean; cancelled?: boolean | undefined; merged?: { into: string } | undefined; changedFiles: string[] }
export interface ShellDeps {
  version: string;
  execRun(task: string, repo: string, test: string | undefined, x?: { signal?: AbortSignal | undefined; approve?: ((plan: { steps: unknown[] }) => Promise<boolean>) | undefined; fromBranch?: string | undefined; context?: string | undefined }): Promise<RunReportLite | null>;
  switchToWeb(): Promise<unknown>;
  cleanups: (() => void | Promise<void>)[];
}

/** Existing `tandemrun <name>` commands: run as-is, so everything in the CLI works from inside the session. */
const PASS = ['agents', 'pool', 'runs', 'show', 'doctor', 'config', 'scores', 'presets', 'preset', 'ping', 'calibrate', 'agent', 'init', 'service', 'ui', 'merge'];
const LOCAL: Record<string, string> = {
  help: 'this list', settings: 'change settings with simple menus', new: 'forget the conversation; the next message starts fresh', diff: 'show what a run changed  [run-id]', merge: 'put a run’s work into your project  [run-id]',
  cd: 'change folder  <path | number | - | ..>', projects: 'list git projects nearby (then /cd <number>)', setup: 'turn this folder into a git project',
  test: 'how the work is checked  <command> | none | auto', web: 'switch to the browser interface', clear: 'clear the screen', exit: 'leave (Ctrl-D works too)',
  runs: 'recent runs', show: 'steps and timeline  [run-id]', agents: 'detected agents and account slots', pool: 'account health  [reset]', doctor: 'check your setup',
  config: 'show or change settings  [key value]', scores: 'measured agent scores', presets: 'list presets', preset: 'apply a preset  <fast|balanced|thorough>', ping: 'test each agent  [--all]',
  calibrate: 'measure the agents  [--full]', agent: 'custom agents  list|new|check|remove', init: 'create .tandemrun.json here', service: 'run in the background', ui: 'choose the interface  [cli|web]',
};
const NAMES = Object.keys(LOCAL).sort();
/** Typed as-is, these run as real shell commands. Deliberately leaves out words that are also plain English ("make", "test", "code", "find"…). */
const SHELL_WORDS = new Set(['git', 'gh', 'ls', 'll', 'la', 'cat', 'pwd', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'node', 'deno', 'python', 'python3', 'pip', 'pip3', 'pytest', 'cargo', 'rustc', 'docker', 'kubectl', 'grep', 'rg', 'mkdir', 'touch', 'cp', 'mv', 'rm', 'echo', 'vim', 'nvim', 'nano', 'curl', 'wget', 'which', 'whoami', 'env', 'sudo', 'kill', 'ps', 'df', 'du']);

/** Is this line a real shell command (git status, npm test…) rather than a request for the agents? Plain English like "make a site" is never a command. */
export function looksLikeShellCommand(line: string): boolean {
  const first = line.trim().split(/\s+/)[0] ?? '';
  return SHELL_WORDS.has(first) || first.startsWith('./') || /^\w+=\S/.test(first);
}

const words = (line: string): string[] => { const out: string[] = []; const re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m; while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]!); return out; };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const expand = (p: string, base: string) => resolve(base, p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

/** Git projects directly inside `dir` (one level), skipping hidden and heavy folders. */
function projectsIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules' && existsSync(join(dir, d.name, '.git')))
      .map((d) => join(dir, d.name));
  } catch { return []; }
}
/** Repos nested below `dir` (two levels), used to refuse turning a folder of projects into one project. */
function nestedRepos(dir: string): string[] {
  const hits: string[] = [];
  for (const a of readdirSafe(dir)) { if (existsSync(join(a, '.git'))) hits.push(a); else for (const b of readdirSafe(a)) if (existsSync(join(b, '.git'))) hits.push(b); }
  return hits;
}
function readdirSafe(dir: string): string[] {
  try { return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules').map((d) => join(dir, d.name)); } catch { return []; }
}

export async function startShell(d: ShellDeps): Promise<void> {
  sessionHints();
  let repo = resolve(process.cwd());
  let prevDir = repo;
  let testOverride: string | undefined;                                // undefined = auto-detect
  let last: { report: RunReportLite; task: string } | null = null;     // the conversation so far
  let abort: AbortController | null = null;                            // set while a run is going
  let answer: ((s: string) => void) | null = null;                     // set while a question (plan approval) is open
  let armedExit = false; let busy = false; let closed = false; let hinted = false;
  let listed: string[] = [];                                           // numbered result of /projects

  const boxW = () => Math.min(cols() - 1, 112);
  const histFile = join(configDir(), 'shell-history');
  let history: string[] = [];
  try { history = readFileSync(histFile, 'utf8').split('\n').filter(Boolean).slice(-300).reverse(); } catch { /* first session */ }

  const rl: Interface = createInterface({
    input: process.stdin, output: process.stdout, history, historySize: 300, prompt: '',
    completer: (line: string): [string[], string] => {
      const m = line.match(/^((?:\/cd|cd)\s+)(.*)$/);
      if (m) {                                  // folder completion for cd
        const typed = m[2]!; const full = expand(typed || '.', repo);
        const base = typed.endsWith('/') || !typed ? full : dirname(full); const stem = typed.endsWith('/') || !typed ? '' : basename(full);
        const names = readdirSafe(base).map((p) => basename(p)).filter((n) => n.startsWith(stem));
        const head = typed.endsWith('/') || !typed ? typed : typed.slice(0, typed.length - stem.length);
        return [names.map((n) => m[1]! + head + n + '/'), line];
      }
      if (!line.startsWith('/') || line.includes(' ')) return [[], line];
      const hits = NAMES.map((n) => '/' + n).filter((n) => n.startsWith(line));
      return [hits.length ? hits : NAMES.map((n) => '/' + n), line];
    },
  });

  const branchOf = () => { const s = repoStatus(repo); return s.isRepo ? s.branch ?? 'detached' : null; };
  // The input sits in its own bordered box: context on the top edge, hints on the bottom edge.
  const GLYPH = '◖◗';
  const prefix = () => c.accent('│') + ' ' + c.accent(GLYPH) + ' ';
  let hintText = '';
  const borders = () => {                                      // right edge + bottom edge, then back to the cursor
    const pos = rl.getCursorPos(); if (pos.rows > 0) return;
    const W = boxW(); const bot = c.accent('╰') + c.dim('─'.repeat(Math.max(0, W - 5 - vlen(hintText))) + ' ') + hintText + c.dim(' ') + c.accent('─╯');
    process.stdout.write(`\x1b[${W}G${c.accent('│')}\x1b[1B\r${bot}\x1b[1A\x1b[${pos.cols + 1}G`);
  };
  function show() {
    const b = branchOf(); const W = boxW();
    const ctx = [c.b(basename(repo) || '/'), b ? c.accent(b) : c.warn('not a git project'), last ? c.dim(`continuing “${clip(last.task.replace(/\s+/g, ' '), 34)}”`) : ''].filter(Boolean).join(c.dim(' · '));
    hintText = c.dim('/help · /cd · /settings · /exit · ⌃C');
    const top = c.accent('╭─ ') + ctx + c.dim(' ') + c.accent('─'.repeat(Math.max(0, W - 5 - vlen(ctx))) + '╮');
    process.stdout.write('\n' + top + '\n\n\n\x1b[2A\r');   // reserve the two rows (input + bottom edge), return to the input row
    rl.setPrompt(prefix()); rl.prompt(); borders();
  }
  process.stdin.on('keypress', () => { if (!busy && !answer && !closed) setImmediate(borders); });
  const ask = (q: string) => new Promise<string>((res) => { answer = res; rl.setPrompt(q); rl.prompt(); });

  // ---- welcome
  const testsLabel = () => {
    if (testOverride !== undefined) return testOverride || 'none';
    const st = repoStatus(repo);
    return st.root ? detectTestCmd(st.root) ?? 'none found' : '—';
  };
  async function panel(title: string) {
    const cfg = loadConfig(); const st = repoStatus(repo); const det = await detectAll();
    const agents = det.map((a) => a.slots.length ? `${c.ok('●')} ${agentc(a.agent)}${a.slots.length > 1 ? c.dim(` ×${a.slots.length}`) : ''}` : `${c.bad('○')} ${c.dim(a.agent)}`).join('   ');
    const pad = (s: string) => c.dim(s.padEnd(9));
    const lines = [
      `${pad('project')}${c.b(tilde(repo))}${st.isRepo ? c.dim(`  ${st.branch ?? 'detached'}${st.dirty ? ' · uncommitted changes (safe, never touched)' : ''}`) : c.warn('  not a git project yet')}`,
      `${pad('agents')}${agents}`,
      `${pad('head')}${agentc(cfg.head)}${c.dim(' · ' + (cfg.autonomy === 'approve' ? 'asks before running a plan' : 'runs on its own') + ' · ' + (cfg.autoMerge === 'always' ? 'merges automatically' : cfg.autoMerge === 'never' ? 'you merge' : 'merges new projects'))}`,
      `${pad('tests')}${testsLabel()}`,
    ];
    console.log(box(lines, { title, width: boxW() + 1, tone: c.accent }));
    if (!det.some((a) => a.slots.length)) console.log(c.warn('\n  No coding agents found yet.') + c.dim('  Install Claude Code, Codex or AGY and sign in once; type anything to see how.'));
    if (!st.isRepo || !st.hasCommit) {
      const near = [...projectsIn(repo), ...projectsIn(dirname(repo))].length;
      console.log(c.warn(`\n  This folder isn’t a git project with a commit yet.`) + c.dim(near ? '  /projects lists the ones nearby, /cd <number> opens one, or /setup makes this one.' : '  /setup makes it one, or /cd to a project.'));
    }
  }
  async function welcome() {
    console.log('\n' + logo());
    console.log(c.dim(`\n  ${d.version}  ·  one head agent coordinating Claude Code, AGY and Codex\n`));
    await panel(`${c.accent('◆')} ${c.b('tandem')} ${c.dim('· ' + basename(repo))}`);
    console.log(`\n  ${c.dim('Type what you want built · after a run, keep typing to continue it')}`);
    console.log(`  ${c.dim('/help commands · /cd change folder · /exit leave · git, npm, ls… run as real commands · Ctrl-C stops a run')}`);
  }

  function help() {
    console.log('\n' + c.b('Talk to it') + c.dim('\n  just type what you want. After a run, the next message continues it.'));
    console.log(c.b('\nRun anything') + c.dim('\n  git, npm, ls, node, python, docker… typed as-is run in the project folder.\n  !<command> forces a shell command · tandemrun <anything> works too.'));
    console.log(c.b('\nCommands'));
    for (const n of NAMES) console.log(`  ${c.accent('/' + n.padEnd(10))} ${c.dim(LOCAL[n]!)}`);
    console.log();
  }

  const self = (args: string[]) => new Promise<void>((res) => {
    const p = spawn(process.execPath, [...process.execArgv, process.argv[1]!, ...args], { cwd: repo, stdio: 'inherit' });
    p.on('exit', () => res()); p.on('error', () => res());
  });
  /** A real shell command in the project folder. The terminal is handed over fully, so interactive tools work. */
  function shell(cmd: string) {
    rl.pause();
    try { process.stdin.setRawMode?.(false); } catch { /* not a TTY */ }
    spawnSync(process.env.SHELL || 'sh', ['-c', cmd], { cwd: repo, stdio: 'inherit' });
    try { process.stdin.setRawMode?.(true); } catch { /* not a TTY */ }
    rl.resume();
  }
  const lastId = (given?: string) => given ?? last?.report.id ?? new Store().listRuns(1)[0]?.id;

  async function changeDir(arg: string | undefined) {
    let to: string;
    if (arg === '-') to = prevDir;
    else if (arg && /^\d+$/.test(arg) && listed[Number(arg) - 1]) to = listed[Number(arg) - 1]!;
    else to = expand(arg || '~', repo);
    if (!isDir(to)) { console.log(c.bad(`  no such folder: ${tilde(to)}`)); return; }
    prevDir = repo; repo = to; last = null; testOverride = undefined;
    try { process.chdir(to); } catch { /* keep going */ }
    await panel(`${c.accent('◆')} ${c.b(basename(to) || '/')}`);
  }
  function projects() {
    const seen = new Set<string>(); listed = [];
    const groups: [string, string[]][] = [['here', projectsIn(repo)], ['beside this folder', projectsIn(dirname(repo))], ['~/Projects', projectsIn(join(homedir(), 'Projects'))]];
    for (const [name, list] of groups) {
      const fresh = list.filter((p) => !seen.has(p) && p !== repo); if (!fresh.length) continue;
      console.log('\n  ' + c.dim(name));
      for (const p of fresh) { seen.add(p); listed.push(p); console.log(`  ${c.accent(String(listed.length).padStart(2))}  ${basename(p)}${c.dim('  ' + tilde(dirname(p)))}`); }
    }
    console.log(listed.length ? c.dim('\n  /cd <number> opens one.') : c.dim('\n  No git projects found nearby. /cd <path> to go somewhere else.'));
  }
  function setup() {
    const st = repoStatus(repo);
    if (st.isRepo && st.hasCommit) { console.log(c.dim('  This folder is already a git project.')); return; }
    const inner = nestedRepos(repo);
    if (inner.length) { console.log(c.warn(`  This looks like a folder of projects (${inner.length} git projects inside, e.g. ${basename(inner[0]!)}), not one project.`) + c.dim('\n  /projects lists them, /cd <number> opens one. I won’t run git init here.')); return; }
    const g = (...a: string[]) => spawnSync('git', ['-c', 'user.name=Tandemrun', '-c', 'user.email=tandemrun@localhost', ...a], { cwd: repo, encoding: 'utf8' });
    if (!st.isRepo) g('init', '-q', '-b', 'main');
    g('add', '-A');
    const r = g('commit', '-q', '--allow-empty', '-m', 'Initial snapshot');
    console.log(r.status === 0 ? c.ok('  ✔ ') + 'This folder is now a git project with a first snapshot.' : c.bad('  could not create the snapshot: ' + (r.stderr || '').trim().split('\n')[0]));
  }

  /** A numbered menu: the answer is a number (Enter cancels). */
  async function pick(title: string, options: [string, string][]): Promise<string | undefined> {
    console.log(`\n  ${c.b(title)}`);
    options.forEach(([, label], i) => console.log(`  ${c.accent(String(i + 1))}  ${label}`));
    const a = (await ask(`\n  ${c.dim('number, Enter to cancel')} ${c.accent('›')} `)).trim();
    const n = Number(a);
    return n >= 1 && n <= options.length ? options[n - 1]![0] : (options.find(([v]) => v === a)?.[0]);
  }
  async function presetMenu() {
    const cur = matchingPreset(loadConfig());
    const v = await pick('Choose a preset', Object.entries(PRESETS).map(([name, p]) => [name, `${c.b(name.padEnd(9))} ${p.label}${name === cur ? c.ok('  ← current') : ''}\n     ${c.dim(p.description)}`]));
    if (v) await self(['preset', v]); else console.log(c.dim('  unchanged'));
  }
  async function settingsMenu() {
    const cfg = loadConfig();
    const key = await pick('What do you want to change?', [
      ['preset', `Preset  ${c.dim(matchingPreset(cfg) ?? 'customised')}`], ['head', `Head agent  ${c.dim(cfg.head)}`],
      ['autonomy', `Run style  ${c.dim(cfg.autonomy === 'approve' ? 'asks before running a plan' : 'runs on its own')}`],
      ['automerge', `Merging  ${c.dim(cfg.autoMerge === 'always' ? 'automatic' : cfg.autoMerge === 'never' ? 'you merge' : 'automatic for new projects')}`],
      ['ui', `Interface  ${c.dim(cfg.ui)}`],
    ]);
    if (!key) return;
    if (key === 'preset') return presetMenu();
    const opts: Record<string, [string, string][]> = {
      head: (await detectAll()).filter((a) => a.slots.length).map((a) => [a.agent, a.agent] as [string, string]),
      autonomy: [['unattended', `Runs on its own  ${c.dim('(default)')}`], ['approve', 'Asks before running a plan']],
      automerge: [['new', `Merge new projects automatically  ${c.dim('(default)')}`], ['always', 'Always merge finished work'], ['never', 'Never: I merge myself']],
      ui: [['cli', 'Terminal'], ['web', 'Browser']],
    };
    const v = await pick(key === 'ui' ? 'Interface' : key === 'head' ? 'Head agent' : key === 'autonomy' ? 'Run style' : 'Merging', opts[key]!);
    if (!v) { console.log(c.dim('  unchanged')); return; }
    await self(key === 'ui' ? ['ui', v] : ['config', key, v]);
  }

  async function doTask(text: string) {
    if (!(await detectAll()).some((a) => a.slots.length)) {
      console.log(box([
        'No coding agents found on this computer. Tandemrun coordinates agents you already have.',
        '',
        `${c.b('Claude Code')}  npm install -g @anthropic-ai/claude-code   ${c.dim('then run: claude')}`,
        `${c.b('Codex')}        npm install -g @openai/codex               ${c.dim('then run: codex')}`,
        `${c.b('AGY')}          install AGY, then run: agy`,
        '',
        c.dim('Sign in once in each, then just type your request again: no restart needed. /doctor checks everything.'),
      ], { title: c.warn('◆ Nothing to work with yet'), tone: c.warn }));
      return;
    }
    abort = new AbortController();
    const cont = last;
    if (cont) console.log(c.dim(`  continuing: ${clip(cont.task.replace(/\s+/g, ' '), 80)}   (/new to start fresh)`));
    try {
      const report = await d.execRun(text, repo, testOverride, {
        signal: abort.signal,
        approve: async (plan) => /^y/i.test((await ask(`\n${c.accent('?')} Run this plan (${plan.steps.length} steps)? ${c.dim('[y/N]')} `)).trim()),
        ...(cont ? { context: cont.task.slice(0, 600), ...(cont.report.merged ? {} : { fromBranch: cont.report.branch }) } : {}),
      });
      if (report) {
        last = { report, task: text };
        console.log(c.dim(report.merged ? '\n  Your files are in place. Keep typing to build on them.' : report.changedFiles.length ? '\n  /diff to look · /merge to keep it · or keep typing to change it further.' : '\n  Keep typing to try again or continue.'));
      }
    } catch (e) { spin.stop(); console.error(c.bad((e as Error).message)); }
    spin.stop(); abort = null;
  }

  async function handle(raw: string) {
    const line = raw.trim();
    if (!line) return;
    try { appendFileSync(histFile, line.replace(/\n/g, ' ') + '\n'); } catch { /* history is a nicety */ }
    if (line.startsWith('!')) return shell(line.slice(1));
    if (!line.startsWith('/')) {
      const w = words(line); const first = w[0]!;
      if (w.length === 1 && ['exit', 'quit', ':q'].includes(first)) return void rl.close();
      if (first === 'cd') return changeDir(w[1]);
      if (first === 'tandemrun' || first === 'tr') return self(w.slice(1));
      if (looksLikeShellCommand(line)) {
        console.log(c.dim('$ ' + line));
        if (!hinted) { hinted = true; console.log(c.dim('  (ran as a shell command. For an agent task, phrase it as a request; ! forces a command.)')); }
        return shell(line);
      }
      return doTask(line);
    }
    const [cmd, ...args] = words(line.slice(1));
    switch (cmd) {
      case 'help': case '?': return help();
      case 'exit': case 'quit': return void rl.close();
      case 'clear': process.stdout.write('\x1b[2J\x1b[H'); return;
      case 'new': last = null; console.log(c.dim('  Fresh start.')); return;
      case 'web': rl.close(); return void (await d.switchToWeb());
      case 'cd': return changeDir(args[0]);
      case 'projects': return projects();
      case 'settings': case 'set': return settingsMenu();
      case 'preset': return args[0] ? self(['preset', args[0]]) : presetMenu();
      case 'ui': return args[0] ? self(['ui', args[0]]) : settingsMenu();
      case 'setup': return setup();
      case 'test': {
        const v = args.join(' ');
        if (!v) { console.log(`  tests: ${testsLabel()}`); return; }
        testOverride = v === 'auto' ? undefined : v === 'none' ? '' : v; console.log(c.dim(`  tests set to ${v}`)); return;
      }
      case 'diff': {
        const id = lastId(args[0]); const run = id ? new Store().getRun(id) : undefined;
        if (!run?.base) { console.log(c.dim('  No run to show. Run something first.')); return; }
        if (run.status === 'merged' || run.status === 'discarded') { console.log(c.dim(`  That run is ${run.status}; its changes are in your project's history.`)); return; }
        spawnSync('git', ['--no-pager', 'diff', '--stat', '--color=always', run.base, run.branch], { cwd: run.repo, stdio: 'inherit' });
        spawnSync('git', ['--no-pager', 'diff', '--color=always', run.base, run.branch], { cwd: run.repo, stdio: 'inherit' });
        return;
      }
      case 'merge': {
        const id = lastId(args[0]); if (!id) { console.log(c.dim('  Nothing to merge yet.')); return; }
        await self(['merge', id]);
        if (last?.report.id === id) last = null; // merged: the next message starts from the project as it is
        return;
      }
      default:
        if (cmd && PASS.includes(cmd)) return self([cmd, ...args]);
        console.log(c.bad(`  unknown command /${cmd ?? ''}`) + c.dim('  — /help lists them'));
    }
  }

  // ---- input loop
  rl.on('line', (line) => {
    armedExit = false;
    if (answer) { const a = answer; answer = null; a(line); return; }
    process.stdout.write('\n');                                  // step below the bottom edge of the input box
    if (busy) { console.log(c.dim('  (a run is in progress — Ctrl-C stops it)')); return; }
    busy = true;
    void handle(line).catch((e) => console.error(c.bad(String((e as Error).message ?? e)))).finally(() => { busy = false; if (!closed) show(); });
  });
  const leave = async () => {
    if (closed) return; closed = true;
    abort?.abort(); spin.stop();
    for (const fn of d.cleanups) { try { await fn(); } catch { /* keep going */ } }
    console.log(c.dim('\nbye'));
    process.exit(0);
  };
  rl.on('close', () => void leave());
  process.removeAllListeners('SIGINT');
  process.on('SIGINT', () => { /* ignored: Ctrl-C reaches a running shell command directly; at the prompt readline handles it */ });
  rl.on('SIGINT', () => {
    if (answer) { const a = answer; answer = null; console.log(); a(''); return; }
    if (abort) { spin.stop(); console.log(c.dim('\n  stopping the run…')); abort.abort(); return; }
    if (rl.line) { rl.write(null as never, { ctrl: true, name: 'u' }); return; }
    if (armedExit) { rl.close(); return; }
    armedExit = true; process.stdout.write('\x1b[1B\r\n'); console.log(c.dim('  (press Ctrl-C again, or type /exit, to leave)')); show();
  });
  process.on('SIGTERM', () => void leave());

  await welcome();
  show();
  await new Promise<void>(() => { /* lives until leave() exits the process */ });
}
