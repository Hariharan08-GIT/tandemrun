import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { box, clip, hints, logo, strip, vlen } from '../src/ui.ts';
import { looksLikeShellCommand } from '../src/shell.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'index.ts');
const which = (b: string) => spawnSync('sh', ['-c', `command -v ${b}`], { encoding: 'utf8' }).stdout.trim();

test('ui: text measuring ignores colour codes and clips with an ellipsis', () => {
  assert.equal(strip('\x1b[38;2;1;2;3mhi\x1b[39m'), 'hi');
  assert.equal(vlen('\x1b[1mabc\x1b[22m'), 3);
  assert.equal(clip('abcdef', 4), 'abc…');
  assert.equal(clip('abc', 10), 'abc');
});

test('ui: every row of a box has the same width, even with colours and long lines', () => {
  const rows = box(['short', '\x1b[31mred line\x1b[39m', 'x'.repeat(300)], { title: 'Title', width: 60 }).split('\n');
  assert.equal(rows.length, 5);
  for (const r of rows) assert.equal(vlen(r), vlen(rows[0]!), r);
});

test('ui: the logo is plain art when not on a terminal and is never wider than the screen', () => {
  const lines = logo().split('\n');
  assert.ok(lines.length >= 3);
  assert.equal(logo(), strip(logo()), 'no colour codes when output is not a TTY');
  for (const l of lines) assert.ok(vlen(l) <= 90);
});

test('ui: inside the session, hints say /merge instead of "tandemrun merge"', () => {
  delete process.env.TANDEMRUN_SHELL;
  assert.equal(hints('run tandemrun merge abc'), 'run tandemrun merge abc');
  process.env.TANDEMRUN_SHELL = '1';
  assert.equal(hints('run tandemrun merge abc'), 'run /merge abc');
  assert.equal(hints('or: tandemrun run "do x"'), 'or: type your request');
  assert.equal(hints('tandemrun config model.claude ""'), '/config model.claude ""');
  delete process.env.TANDEMRUN_SHELL;
});

test('shell: real commands run as commands, plain English goes to the agents', () => {
  for (const cmd of ['git status', 'npm test', 'ls -la', 'echo hi && ls', './run.sh', 'FOO=1 node x.js', 'docker ps']) assert.ok(looksLikeShellCommand(cmd), cmd);
  // words that are both a command and ordinary English must stay requests
  for (const ask of ['make a landing page', 'test the login flow', 'find the bug in search', 'code review the parser', 'add a footer', 'go to the settings page', 'build a todo app', 'open the menu on mobile']) assert.ok(!looksLikeShellCommand(ask), ask);
});

// ---- nothing installed: the product must say so clearly, not crash
const noAgents = () => {
  const bin = mkdtempSync(join(tmpdir(), 'noagents-')); mkdirSync(bin, { recursive: true });
  for (const b of ['node', 'git', 'sh', 'env']) symlinkSync(which(b), join(bin, b));
  const home = mkdtempSync(join(tmpdir(), 'home-'));
  // XDG_* are set explicitly: a developer's environment often points them at their real settings
  return { PATH: bin, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'), TANDEMRUN_HOME: join(home, 'tandemrun'), TANDEMRUN_DATA: mkdtempSync(join(tmpdir(), 'data-')), NO_COLOR: '1' };
};

test('no agents installed: doctor says what to install and exits non-zero', () => {
  const r = spawnSync(process.execPath, [CLI, 'doctor'], { encoding: 'utf8', env: noAgents() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /No coding agents found/);
  assert.match(r.stdout, /npm install -g @anthropic-ai\/claude-code/);
  assert.match(r.stdout, /Not ready yet/);
});

test('no agents installed: agents lists them as not installed and run refuses with a pointer to doctor', () => {
  const env = noAgents();
  const a = spawnSync(process.execPath, [CLI, 'agents'], { encoding: 'utf8', env });
  assert.match(a.stdout, /not installed/);
  const r = spawnSync(process.execPath, [CLI, 'run', 'do something'], { encoding: 'utf8', env, cwd: mkdtempSync(join(tmpdir(), 'cwd-')) });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /No agents found/);
});

test('the version flag works', () => {
  const r = spawnSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' });
  assert.match(r.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('input: arrow keys, Ctrl combinations, delete and pasted text are told apart', async () => {
  const { parseKeys } = await import('../src/input.ts');
  const names = (s: string) => [...parseKeys(s)].map((k) => k.name + (k.text !== undefined ? ':' + k.text : ''));
  assert.deepEqual(names('\x1b[A\x1b[B\x1b[C\x1b[D'), ['up', 'down', 'right', 'left']);
  assert.deepEqual(names('ab\r'), ['text:ab', 'enter']);
  assert.deepEqual(names('\x7f\x1b[3~\x1b[H\x1b[F'), ['backspace', 'delete', 'home', 'end']);
  assert.deepEqual(names('\x03\x04\t'), ['ctrl-c', 'ctrl-d', 'tab']);
  assert.deepEqual(names('\x1b[1;5C\x1b[1;5D'), ['word-right', 'word-left']);
  assert.deepEqual(names('\x1b[200~line one\nline two\x1b[201~'), ['paste:line one\nline two']);
  assert.deepEqual(names('\x1b'), ['escape']);
});

import { limit, shows, wrap, sayLines, resultLines, changeLines, textBlock } from '../src/feed.ts';

test('verbosity levels are ordered quiet < normal < detailed < full', () => {
  assert.ok(shows('full', 'detailed') && shows('detailed', 'detailed') && shows('normal', 'normal'));
  assert.ok(!shows('quiet', 'normal') && !shows('normal', 'detailed') && !shows('detailed', 'full'));
});

test('wrap keeps line breaks, indentation and breaks very long words', () => {
  const w = wrap('one two three four five six seven eight nine ten', 20);
  assert.ok(w.every((l) => [...l].length <= 20), w.join('|'));
  assert.equal(w.join(' '), 'one two three four five six seven eight nine ten');
  assert.deepEqual(wrap('a\n\n  indented line', 40), ['a', '', '  indented line']);
  const long = wrap('x'.repeat(50), 20);
  assert.ok(long.length >= 3 && long.every((l) => [...l].length <= 20));
});

test('limit trims long output but says how much was left out', () => {
  const lines = Array.from({ length: 40 }, (_, i) => 'line ' + i);
  const l = limit(lines, 10);
  assert.equal(l.length, 11);
  assert.match(strip(l.join('\n')), /… 30 more lines/);
  assert.equal(limit(['a', 'b'], 10).length, 2);
});

test('what an agent says, what a tool printed and what an edit changed are all shown in full', () => {
  const say = strip(sayLines('agy:2', 'I will add **a test** and run `npm test`.').join('\n'));
  assert.match(say, /agy says/); assert.match(say, /I will add a test and run npm test\./);
  assert.match(strip(resultLines('PASS a\nFAIL b', false).join('\n')), /FAIL b/);
  const ch = changeLines('- old\n+ new');
  assert.match(strip(ch.join('\n')), /- old/); assert.match(strip(ch.join('\n')), /\+ new/);
  assert.match(strip(textBlock('The head wants to double check the plan.').join('\n')), /double check/);
});

test('the verbosity command lists the levels and saves a choice (isolated settings)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'tr-verb-'));
  const env = { ...process.env, HOME: tmp, XDG_CONFIG_HOME: join(tmp, 'c'), XDG_DATA_HOME: join(tmp, 'd'), TANDEMRUN_HOME: join(tmp, 't'), TANDEMRUN_DATA: join(tmp, 'x'), NO_COLOR: '1' };
  const run = (...a: string[]) => spawnSync('node', [CLI, ...a], { env, encoding: 'utf8' });
  assert.match(run('verbosity').stdout, /verbosity: detailed/);
  assert.match(run('verbosity', 'full').stdout, /verbosity set to full/);
  assert.match(run('verbosity').stdout, /verbosity: full/);
  assert.equal(run('verbosity', 'loud').status, 2);
  rmSync(tmp, { recursive: true, force: true });
});
