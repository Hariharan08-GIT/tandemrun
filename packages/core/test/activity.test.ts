import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeTool, shortCommand, shortPath } from '../src/activity.ts';
import { makeFeed, type RunEvent } from '../src/index.ts';
import { claude } from '../src/adapters/claude.ts';
import { codex } from '../src/adapters/codex.ts';
import { agy } from '../src/adapters/agy.ts';

test('shortPath keeps the last three segments; shortCommand unwraps the login shell', () => {
  assert.equal(shortPath('/home/u/proj/src/components/Header.tsx'), '…/src/components/Header.tsx');
  assert.equal(shortPath('src/a.ts'), 'src/a.ts');
  assert.equal(shortPath(undefined), 'a file');
  assert.equal(shortCommand("/usr/bin/zsh -lc 'cat a.js'"), 'cat a.js');
  assert.equal(shortCommand('/bin/bash -lc "npm test -- --watch=false"'), 'npm test -- --watch=false');
  assert.equal(shortCommand('ls -la'), 'ls -la');
  assert.ok(shortCommand('x '.repeat(100)).length <= 80);
});

test('describeTool: labels for the common tools of every built-in agent', () => {
  assert.deepEqual(describeTool('Read', { file_path: '/a/b/c/d.ts' }), { act: 'read', label: 'Reading …/b/c/d.ts' });
  assert.deepEqual(describeTool('read_file', { Path: 'x.js' }), { act: 'read', label: 'Reading x.js' });
  assert.deepEqual(describeTool('Grep', { pattern: 'foo' }), { act: 'search', label: 'Searching for "foo"' });
  assert.equal(describeTool('Glob', { pattern: '**/*.ts' }).label, 'Finding files **/*.ts');
  assert.deepEqual(describeTool('Edit', { file_path: 'a.ts' }), { act: 'edit', label: 'Editing a.ts' });
  assert.deepEqual(describeTool('Write', { file_path: 'a.ts' }), { act: 'edit', label: 'Writing a.ts' });
  assert.deepEqual(describeTool('Bash', { command: 'npm test' }), { act: 'run', label: 'Running npm test' });
  assert.deepEqual(describeTool('run_command', { CommandLine: 'ls' }), { act: 'run', label: 'Running ls' });
  assert.deepEqual(describeTool('WebFetch', { url: 'https://example.com/docs/x' }), { act: 'web', label: 'Fetching example.com' });
  assert.deepEqual(describeTool('WebSearch', { query: 'node sqlite' }), { act: 'web', label: 'Searching the web: node sqlite' });
  assert.deepEqual(describeTool('SomethingNew', {}), { act: 'other', label: 'Using SomethingNew' });
  assert.deepEqual(describeTool('Read', undefined), { act: 'read', label: 'Reading a file' }); // never throws on odd input
});

test('paths inside the working directory are shown relative to it', () => {
  const cwd = '/home/u/proj/.tandemrun/worktrees/run1';
  assert.equal(describeTool('Read', { file_path: cwd + '/src/app.ts' }, cwd).label, 'Reading src/app.ts');
  assert.equal(describeTool('Bash', { command: 'cat ' + cwd + '/a.js' }, cwd).label, 'Running cat a.js');
  assert.equal(describeTool('Read', { file_path: '/etc/hosts' }, cwd).label, 'Reading /etc/hosts'); // outside: kept
  const fc = codex.parse(JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: cwd + '/a.ts' }] } }), { cwd });
  assert.equal((fc[0] as { label: string }).label, 'Edited a.ts');
});

test('adapters: real tool-call lines become activity events', () => {
  const cl = claude.parse(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/p/a.js' } }] } }));
  assert.deepEqual(cl, [{ type: 'activity', act: 'read', label: 'Reading /p/a.js' }]);
  const think = claude.parse(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'ok' }] } }));
  assert.deepEqual(think.map((e) => e.type), ['activity', 'text']);

  const cx = codex.parse(JSON.stringify({ type: 'item.started', item: { id: 'i', type: 'command_execution', command: "/usr/bin/zsh -lc 'cat a.js'", status: 'in_progress' } }));
  assert.deepEqual(cx, [{ type: 'activity', act: 'run', label: 'Running cat a.js' }]);
  const done = codex.parse(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'x', exit_code: 0 } }));
  assert.deepEqual(done, []); // the start already told the story; do not repeat it
  const fc = codex.parse(JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'src/a.ts', kind: 'update' }, { path: 'b.ts', kind: 'add' }] } }));
  assert.deepEqual(fc, [{ type: 'activity', act: 'edit', label: 'Edited src/a.ts, b.ts' }]);

  const active = agy.parse(JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls' } } } }));
  assert.deepEqual(active, [{ type: 'activity', act: 'run', label: 'Running ls' }]);
  const doneA = agy.parse(JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls' } } } }));
  assert.deepEqual(doneA, []);
});

test('makeFeed: drops repeats, caps activity, throttles narration and flushes the last words', () => {
  const out: RunEvent[] = []; let t = 0;
  const f = makeFeed((e) => out.push(e), 's1', 'claude', true, () => t, 3, 1000);
  f.onEvent({ type: 'activity', act: 'read', label: 'A' });
  f.onEvent({ type: 'activity', act: 'read', label: 'A' }); // repeat
  f.onEvent({ type: 'activity', act: 'read', label: 'B' });
  f.onEvent({ type: 'activity', act: 'read', label: 'C' });
  f.onEvent({ type: 'activity', act: 'read', label: 'D' }); // over the cap of 3
  assert.deepEqual(out.map((e: any) => e.label), ['A', 'B', 'C']);

  out.length = 0; t = 5000;
  f.onEvent({ type: 'text', text: 'Looking', delta: true });    // first narration goes out at once
  f.onEvent({ type: 'text', text: ' at the', delta: true });    // inside the window: held back
  f.onEvent({ type: 'text', text: ' code', delta: true });
  assert.equal(out.length, 1);
  f.flush();
  assert.equal(out.length, 2);
  assert.equal((out[1] as any).text, 'Looking at the code');
  f.flush(); assert.equal(out.length, 2); // nothing new: nothing sent
});

test('makeFeed: the head (not a plan step) shows actions but never its raw JSON narration', () => {
  const out: RunEvent[] = [];
  const f = makeFeed((e) => out.push(e), 'plan', 'claude', false);
  f.onEvent({ type: 'text', text: '{"steps":[]}' }); f.flush();
  f.onEvent({ type: 'activity', act: 'read', label: 'Reading README.md' });
  assert.deepEqual(out.map((e) => e.kind), ['step_activity']);
});
