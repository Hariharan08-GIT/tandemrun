import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULTS, runAgent, runPipeline, type Adapter, type AgentId, type Slot } from '../src/index.ts';

process.env.FOUNDRY_DATA = mkdtempSync(join(tmpdir(), 'foundry-data-'));

/** A fake agent: prefix[1] picks behaviour: ok | quota | hang. Write mode creates a file. */
const fake = (id: AgentId, reply: string): Adapter => ({
  id,
  detect: async () => [],
  build(slot, o) {
    const js = `
      const b = process.argv[1];
      if (b === 'hang') setInterval(() => {}, 1000);
      else if (b === 'quota') { console.log(JSON.stringify({ rate: true })); process.exit(1); }
      else {
        if (process.argv[2] === 'write') require('fs').writeFileSync('feature.txt', 'built by ${id}');
        console.log(JSON.stringify({ text: ${JSON.stringify(reply)} }));
        console.log(JSON.stringify({ done: true }));
      }`;
    return { cmd: process.execPath, args: ['-e', js, slot.prefix[1] ?? 'ok', o.mode], stdin: null };
  },
  parse(line) {
    const j = JSON.parse(line);
    if (j.rate) return [{ type: 'rate_limit', detail: 'quota' }];
    if (j.text) return [{ type: 'text', text: j.text }];
    return j.done ? [{ type: 'done', ok: true }] : [];
  },
});
const slot = (agent: string, mode = 'ok'): Slot => ({ id: `${agent}:${mode}`, label: mode, prefix: ['x', mode] });

test('runner: kernel kills a hung agent at the timeout', async () => {
  const r = await runAgent(fake('agy', ''), slot('agy', 'hang'), { prompt: '', cwd: tmpdir(), mode: 'read', timeoutMs: 400 });
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
  assert.ok(r.durationMs < 3000);
});

test('pipeline: research -> build -> verify -> review, with quota failover, in an isolated worktree', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'foundry-repo-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(repo, 'README.md'), 'hi'); g('add', '-A'); g('commit', '-q', '-m', 'init');

  const lines: string[] = [];
  const report = await runPipeline(DEFAULTS, { task: 'add feature', repoDir: repo, testCmd: 'test -f feature.txt' }, {
    adapters: { codex: fake('codex', 'research notes'), agy: fake('agy', 'built it'), claude: fake('claude', 'APPROVE looks good') },
    // agy: first slot is out of quota, second works -> failover
    slots: { codex: [slot('codex')], agy: [slot('agy', 'quota'), slot('agy', 'ok')], claude: [slot('claude')] },
    log: (l) => lines.push(l),
  });

  assert.deepEqual(report.stages.map((s) => s.name), ['research', 'build', 'verify', 'review']);
  const build = report.stages.find((s) => s.name === 'build')!;
  assert.deepEqual(build.attempts, ['agy:quota', 'agy:ok']);
  assert.equal(report.ok, true);
  assert.deepEqual(report.changedFiles, ['feature.txt']);
  // Isolation: user's checkout untouched, work is on its own branch.
  assert.equal(existsSync(join(repo, 'feature.txt')), false);
  assert.equal(g('show', `${report.branch}:feature.txt`), 'built by agy');
  assert.equal(g('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
  assert.ok(readFileSync(join(report.runDir, 'events.jsonl'), 'utf8').includes('"stage":"build"'));
});

test('pipeline: failing kernel test marks run not ok', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'foundry-repo-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(repo, 'a'), '1'); g('add', '-A'); g('commit', '-q', '-m', 'init');
  const report = await runPipeline(DEFAULTS, { task: 't', repoDir: repo, testCmd: 'exit 1' }, {
    adapters: { codex: fake('codex', 'n'), agy: fake('agy', 'b'), claude: fake('claude', 'APPROVE') },
    slots: { codex: [slot('codex')], agy: [slot('agy')], claude: [slot('claude')] },
  });
  assert.equal(report.ok, false);
  assert.equal(report.stages.find((s) => s.name === 'verify')!.ok, false);
});

test('runner: stall watcher kills a silent agent long before the hard timeout', async () => {
  const silent: Adapter = { id: 'agy', detect: async () => [], parse: () => [],
    build: () => ({ cmd: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], stdin: null }) };
  const r = await runAgent(silent, slot('agy'), { prompt: '', cwd: tmpdir(), mode: 'read', timeoutMs: 20_000, stallMs: 300 });
  assert.equal(r.stalled, true);
  assert.equal(r.timedOut, false);
  assert.ok(r.durationMs < 3000);
  assert.ok(r.events.some((e) => e.type === 'error' && /stalled/.test(e.message)));
});

test('runner: output keeps the stall timer alive', async () => {
  const chatty: Adapter = { id: 'agy', detect: async () => [], parse: (l) => (l === 'end' ? [{ type: 'done', ok: true }] : []),
    build: () => ({ cmd: process.execPath, args: ['-e', 'let n=0;const i=setInterval(()=>{console.log("tick");if(++n==6){console.log("end");clearInterval(i)}},100)'], stdin: null }) };
  const r = await runAgent(chatty, slot('agy'), { prompt: '', cwd: tmpdir(), mode: 'read', timeoutMs: 20_000, stallMs: 400 });
  assert.equal(r.ok, true);
  assert.equal(r.stalled, false);
});
