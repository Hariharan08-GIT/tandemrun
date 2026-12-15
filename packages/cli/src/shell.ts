import { createInterface, type Interface } from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { configDir, detectAll, detectTestCmd, loadConfig, repoStatus, Store } from '@tandemrun/core';

type Paint = { dim(s: string): string; b(s: string): string; ok(s: string): string; bad(s: string): string };
interface RunReportLite { id: string; branch: string; base: string; ok: boolean; cancelled?: boolean | undefined; merged?: { into: string } | undefined; changedFiles: string[] }
export interface ShellDeps {
  c: Paint;
  version: string;
  execRun(task: string, repo: string, test: string | undefined, x?: { signal?: AbortSignal | undefined; approve?: ((plan: { steps: unknown[] }) => Promise<boolean>) | undefined; fromBranch?: string | undefined; context?: string | undefined }): Promise<RunReportLite | null>;
  switchToWeb(): Promise<unknown>;
  cleanups: (() => void | Promise<void>)[];
}

/** Commands that already exist as `tandemrun <name>`: run them as-is, so everything in the CLI works from inside the session. */
const PASS = ['agents', 'pool', 'runs', 'show', 'doctor', 'config', 'scores', 'presets', 'preset', 'ping', 'calibrate', 'agent', 'init', 'service', 'ui', 'merge'];
const LOCAL: Record<string, string> = {
  help: 'this list', new: 'forget the conversation; the next message starts fresh', diff: 'show what a run changed  [run-id]', merge: 'put a run’s work into your project  [run-id]',
  cd: 'work on another project  <folder>', test: 'how the work is checked  <command> | none | auto', web: 'switch to the browser interface', clear: 'clear the screen', exit: 'leave (Ctrl-D works too)',
  runs: 'recent runs', show: 'steps and timeline  [run-id]', agents: 'detected agents and account slots', pool: 'account health  [reset]', doctor: 'check your setup',
  config: 'show or change settings  [key value]', scores: 'measured agent scores', presets: 'list presets', preset: 'apply a preset  <fast|balanced|thorough>', ping: 'test each agent  [--all]',
  calibrate: 'measure the agents  [--full]', agent: 'custom agents  list|new|check|remove', init: 'create .tandemrun.json here', service: 'run in the background', ui: 'choose the interface  [cli|web]',
};
const NAMES = Object.keys(LOCAL).sort();

const words = (line: string): string[] => { const out: string[] = []; const re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m; while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]!); return out; };

export async function startShell(d: ShellDeps): Promise<void> {
  const { c } = d;
  let repo = resolve(process.cwd());
  let testOverride: string | undefined;                       // undefined = auto-detect
  let last: { report: RunReportLite; task: string } | null = null;   // the conversation so far (one step deep)
  let abort: AbortController | null = null;                   // set while a run is going
  let answer: ((s: string) => void) | null = null;            // set while a question (plan approval) is open
  let armedExit = false;

  const histFile = join(configDir(), 'shell-history');
  let history: string[] = [];
  try { history = readFileSync(histFile, 'utf8').split('\n').filter(Boolean).slice(-300).reverse(); } catch { /* first session */ }

  const label = () => `${basename(repo)}`;
  const prompt = () => `${c.dim(label())} ${last ? c.b('↳') : c.b('❯')} `;
  const rl: Interface = createInterface({
    input: process.stdin, output: process.stdout, history, historySize: 300, prompt: prompt(),
    completer: (line: string): [string[], string] => {
      if (!line.startsWith('/') || line.includes(' ')) return [[], line];
      const hits = NAMES.map((n) => '/' + n).filter((n) => n.startsWith(line));
      return [hits.length ? hits : NAMES.map((n) => '/' + n), line];
    },
  });
  const show = () => { rl.setPrompt(prompt()); rl.prompt(); };
  const ask = (q: string) => new Promise<string>((res) => { answer = res; process.stdout.write(q); });

  // ---- banner
  async function banner() {
    const cfg = loadConfig();
    const st = repoStatus(repo);
    const det = await detectAll();
    const agents = det.map((a) => a.slots.length ? c.ok('●') + ' ' + a.agent + (a.slots.length > 1 ? c.dim(`×${a.slots.length}`) : '') : c.bad('○') + ' ' + c.dim(a.agent)).join('   ');
    const tests = testOverride !== undefined ? (testOverride || 'none') : (st.root ? detectTestCmd(st.root) ?? 'none found' : '—');
    console.log(`\n  ${c.b('tandemrun')} ${c.dim(d.version)}\n`);
    console.log(`  ${c.dim('project ')} ${repo}${st.isRepo ? c.dim(`  (${st.branch ?? 'detached'}${st.dirty ? ', uncommitted changes — safe, never touched' : ''})`) : c.bad('  not a git project yet')}`);
    console.log(`  ${c.dim('agents  ')} ${agents}   ${c.dim('head: ' + cfg.head + ' · ' + (cfg.autonomy === 'approve' ? 'asks before running' : 'runs on its own'))}`);
    console.log(`  ${c.dim('tests   ')} ${tests}\n`);
    console.log(`  ${c.dim('Type what you want built. After a run, keep typing to continue it.')}`);
    console.log(`  ${c.dim('/help lists commands · Tab completes · Ctrl-C stops a run · /new starts fresh')}\n`);
    if (!st.isRepo || !st.hasCommit) console.log(c.bad(`  This folder isn’t a git project with a commit yet. Run: git init && git add -A && git commit -m init  (or /cd to a project)\n`));
  }

  function help() {
    console.log('\n' + c.b('Talk to it') + '\n  just type what you want. After a run, the next message continues it.\n  !<cmd>   run a shell command in the project folder\n\n' + c.b('Commands'));
    for (const n of NAMES) console.log(`  /${n.padEnd(10)} ${c.dim(LOCAL[n]!)}`);
    console.log();
  }

  const self = (args: string[]) => new Promise<void>((res) => {
    const p = spawn(process.execPath, [...process.execArgv, process.argv[1]!, ...args], { cwd: repo, stdio: 'inherit' });
    p.on('exit', () => res()); p.on('error', () => res());
  });
  const lastId = (given?: string) => given ?? last?.report.id ?? new Store().listRuns(1)[0]?.id;

  async function doTask(text: string) {
    abort = new AbortController();
    const cont = last; // a stopped or failed run can be continued too
    if (cont) console.log(c.dim(`continuing: ${cont.task.slice(0, 80)}${cont.task.length > 80 ? '…' : ''}   (/new to start fresh)`));
    try {
      const report = await d.execRun(text, repo, testOverride, {
        signal: abort.signal,
        approve: async (plan) => /^y/i.test((await ask(`\nRun this plan (${plan.steps.length} steps)? [y/N] `)).trim()),
        ...(cont ? { context: cont.task.slice(0, 600), ...(cont.report.merged ? {} : { fromBranch: cont.report.branch }) } : {}),
      });
      if (report) {
        last = { report, task: text };
        console.log(c.dim(report.merged ? '\n  Your files are in place. Keep typing to build on them.\n' : report.changedFiles.length ? '\n  /diff to look · /merge to keep it · or keep typing to change it further.\n' : '\n  Keep typing to try again or continue.\n'));
      }
    } catch (e) { console.error(c.bad((e as Error).message)); }
    abort = null;
  }

  async function handle(raw: string) {
    const line = raw.trim();
    if (!line) return;
    try { appendFileSync(histFile, line.replace(/\n/g, ' ') + '\n'); } catch { /* history is a nicety */ }
    if (line.startsWith('!')) { spawnSync(process.env.SHELL || 'sh', ['-c', line.slice(1)], { cwd: repo, stdio: 'inherit' }); return; }
    if (!line.startsWith('/')) return doTask(line);
    const [cmd, ...args] = words(line.slice(1));
    switch (cmd) {
      case 'help': case '?': return help();
      case 'exit': case 'quit': return void rl.close();
      case 'clear': process.stdout.write('\x1b[2J\x1b[H'); return;
      case 'new': last = null; console.log(c.dim('Fresh start.')); return;
      case 'web': rl.close(); return void (await d.switchToWeb());
      case 'cd': {
        const to = resolve(repo, args[0] ?? '~'.replace('~', process.env.HOME ?? '.'));
        if (!existsSync(to)) { console.log(c.bad(`no such folder: ${to}`)); return; }
        repo = to; last = null; process.chdir(to); return banner();
      }
      case 'test': {
        const v = args.join(' ');
        if (!v) { console.log(`tests: ${testOverride === undefined ? 'auto-detected' : testOverride || 'none'}`); return; }
        testOverride = v === 'auto' ? undefined : v === 'none' ? '' : v; console.log(c.dim(`tests set to ${v}`)); return;
      }
      case 'diff': {
        const id = lastId(args[0]); const run = id ? new Store().getRun(id) : undefined;
        if (!run?.base) { console.log(c.dim('No run to show. Run something first.')); return; }
        if (run.status === 'merged' || run.status === 'discarded') { console.log(c.dim(`That run is ${run.status}; its changes are in your project's history.`)); return; }
        spawnSync('git', ['--no-pager', 'diff', '--stat', '--color=always', run.base, run.branch], { cwd: run.repo, stdio: 'inherit' });
        spawnSync('git', ['--no-pager', 'diff', '--color=always', run.base, run.branch], { cwd: run.repo, stdio: 'inherit' });
        return;
      }
      case 'merge': {
        const id = lastId(args[0]); if (!id) { console.log(c.dim('Nothing to merge yet.')); return; }
        await self(['merge', id]);
        if (last?.report.id === id) last = null; // merged: the next message starts from the project as it is
        return;
      }
      default:
        if (cmd && PASS.includes(cmd)) return self([cmd, ...args]);
        console.log(c.bad(`unknown command /${cmd ?? ''}`) + c.dim('  — /help lists them'));
    }
  }

  // ---- input loop
  let busy = false;
  rl.on('line', (line) => {
    armedExit = false;
    if (answer) { const a = answer; answer = null; a(line); return; }
    if (busy) { console.log(c.dim('  (a run is in progress — Ctrl-C stops it)')); return; }
    busy = true;
    void handle(line).catch((e) => console.error(c.bad(String((e as Error).message ?? e)))).finally(() => { busy = false; if (!closed) show(); });
  });
  let closed = false;
  const leave = async () => {
    if (closed) return; closed = true;
    abort?.abort();
    for (const fn of d.cleanups) { try { await fn(); } catch { /* keep going */ } }
    console.log(c.dim('\nbye'));
    process.exit(0);
  };
  rl.on('close', () => void leave());
  process.removeAllListeners('SIGINT');
  rl.on('SIGINT', () => {
    if (answer) { const a = answer; answer = null; console.log(); a(''); return; }
    if (abort) { console.log(c.dim('\nstopping the run…')); abort.abort(); return; }
    if (rl.line) { rl.write(null as never, { ctrl: true, name: 'u' }); return; }
    if (armedExit) { rl.close(); return; }
    armedExit = true; console.log(c.dim('\n(press Ctrl-C again, or type /exit, to leave)')); show();
  });
  process.on('SIGTERM', () => void leave());

  await banner();
  show();
  await new Promise<void>(() => { /* lives until leave() exits the process */ });
}
