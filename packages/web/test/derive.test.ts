import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentStates, derive, parseDiff, plainText, shows, statusLine, formatDuration, type RunEvt } from '../lib/derive.ts';

const plan: RunEvt = { kind: 'plan', source: 'head', note: 'n', steps: [
  { id: 's1', agent: 'codex', mode: 'read', goal: 'research it', needs: [] },
  { id: 's2', agent: 'agy', mode: 'write', goal: 'build it', needs: ['s1'] },
  { id: 's3', agent: 'claude', mode: 'read', goal: 'review it', needs: ['s2'] }] };

test('derive: phases and the plain-English status line follow the events', () => {
  const evs: RunEvt[] = [{ kind: 'run_started' }, { kind: 'planning', head: 'claude' }];
  assert.equal(statusLine(derive(evs)), 'Claude is planning the work…');
  evs.push(plan, { kind: 'step_started', id: 's1', agent: 'codex', slot: 'codex:1', mode: 'read' });
  let st = derive(evs);
  assert.equal(st.steps.length, 3);
  assert.equal(statusLine(st), 'Codex is looking into it');
  evs.push({ kind: 'step_finished', id: 's1', agent: 'codex', ok: true, status: 'done', summary: 'notes', durationMs: 1000 },
    { kind: 'step_started', id: 's2', agent: 'agy', slot: 'agy:2', mode: 'write' });
  st = derive(evs);
  assert.equal(statusLine(st), 'AGY is writing code');
  assert.equal(st.steps[1]!.slot, 'agy:2');
  assert.equal(st.steps[0]!.status, 'done');
});

test('derive: parallel readers produce a combined status line; failover is counted', () => {
  const st = derive([plan,
    { kind: 'step_started', id: 's1', agent: 'codex', slot: 'codex:1', mode: 'read' },
    { kind: 'step_failover', id: 's1', from: 'agy:1', reason: 'out of quota' },
    { kind: 'step_started', id: 's3', agent: 'claude', slot: 'claude:1', mode: 'read' }]);
  assert.equal(statusLine(st), 'Codex is looking into it · Claude is looking into it');
  assert.equal(st.failovers, 1);
});

test('derive: finished ok / failed / cancelled; unstarted steps become skipped', () => {
  const ok = derive([plan, { kind: 'run_finished', ok: true, reason: 'fine' }]);
  assert.equal(ok.phase, 'finished'); assert.equal(ok.finished!.ok, true);
  assert.deepEqual(ok.steps.map((s) => s.status), ['skipped', 'skipped', 'skipped']);
  const stopped = derive([plan, { kind: 'cancelled', reason: 'stopped by user' }, { kind: 'run_finished', ok: false, reason: 'stopped by user' }]);
  assert.equal(stopped.finished!.cancelled, true);
  assert.equal(statusLine(stopped), 'Stopped.');
  assert.equal(statusLine(derive([plan, { kind: 'run_finished', ok: false, reason: 'x' }])), 'Finished, but this needs your attention.');
});

test('derive: approval wait, tests and follow-up steps from a later round', () => {
  let st = derive([plan, { kind: 'awaiting_approval' }]);
  assert.equal(st.phase, 'awaiting_approval');
  st = derive([plan, { kind: 'verify', ok: false, cmd: 'npm test', output: 'boom' }, { kind: 'deciding', round: 0 },
    { kind: 'step_started', id: 'f1', agent: 'agy', slot: 'agy:1', mode: 'write' }]);
  assert.equal(st.verify!.ok, false);
  assert.equal(st.steps.find((s) => s.id === 'f1')!.round, 1);
});

test('parseDiff: files, counts and line kinds; skips headers', () => {
  const d = `diff --git a/a.txt b/a.txt
index 111..222 100644
--- a/a.txt
+++ b/a.txt
@@ -1,2 +1,2 @@
 keep
-old
+new
diff --git a/b.js b/b.js
new file mode 100644
--- /dev/null
+++ b/b.js
@@ -0,0 +1 @@
+hello
\\ No newline at end of file
`;
  const f = parseDiff(d);
  assert.deepEqual(f.map((x) => [x.path, x.added, x.removed]), [['a.txt', 1, 1], ['b.js', 1, 0]]);
  assert.deepEqual(f[0]!.lines.map((l) => l.kind), ['hunk', 'ctx', 'del', 'add']);
  assert.equal(parseDiff('').length, 0);
});

test('formatDuration', () => { assert.equal(formatDuration(4200), '4s'); assert.equal(formatDuration(125000), '2m 05s'); });

import { agentColor, agentLabel } from '../lib/derive.ts';

test('custom agents: labels from the plugin, stable distinct colours, built-ins keep theirs', () => {
  assert.equal(agentLabel('claude'), 'Claude');
  assert.equal(agentLabel('tinybot', { tinybot: 'TinyBot' }), 'TinyBot');
  assert.equal(agentLabel('aider'), 'Aider', 'falls back to a capitalised id');
  assert.equal(agentColor('claude'), 'var(--claude)');
  assert.equal(agentColor('aider'), agentColor('aider'));
  assert.notEqual(agentColor('aider'), agentColor('opencode'));
  const st = derive([
    { kind: 'plan', source: 'head', steps: [{ id: 's1', agent: 'tinybot', mode: 'write', goal: 'build', needs: [] }] },
    { kind: 'step_started', id: 's1', agent: 'tinybot', slot: 'tinybot:1', mode: 'write' }], { tinybot: 'TinyBot' });
  assert.equal(statusLine(st, { tinybot: 'TinyBot' }), 'TinyBot is writing code');
  assert.match(st.log.at(-1)!.text, /TinyBot started s1/);
});

test('derive: a write step that finished but changed nothing is marked changed=false', () => {
  const st = derive([
    { kind: 'plan', source: 'head', steps: [{ id: 's1', agent: 'agy', mode: 'write', goal: 'build', needs: [] }] },
    { kind: 'step_started', id: 's1', agent: 'agy', slot: 'agy:1', mode: 'write' },
    { kind: 'step_finished', id: 's1', agent: 'agy', ok: true, status: 'done', summary: 'x', durationMs: 5, changed: false }]);
  assert.equal(st.steps[0]!.changed, false);
  assert.equal(derive([{ kind: 'plan', source: 'head', steps: [{ id: 's1', agent: 'agy', mode: 'write', goal: 'b', needs: [] }] },
    { kind: 'step_finished', id: 's1', agent: 'agy', ok: true, status: 'done', summary: '', durationMs: 1 }]).steps[0]!.changed, undefined);
});

test('derive: activity and narration attach to their step; the status line says what the agent is doing', () => {
  const evs: RunEvt[] = [plan, { kind: 'step_started', id: 's1', agent: 'codex', slot: 'codex:1', mode: 'read', t: 1 },
    { kind: 'step_activity', id: 's1', agent: 'codex', act: 'read', label: 'Reading src/a.ts', t: 2 },
    { kind: 'step_activity', id: 's1', agent: 'codex', act: 'run', label: 'Running npm test', t: 3 },
    { kind: 'step_say', id: 's1', agent: 'codex', text: 'Checking the tests', t: 4 }];
  const st = derive(evs);
  const s1 = st.steps.find((s) => s.id === 's1')!;
  assert.deepEqual(s1.activity.map((a) => a.label), ['Reading src/a.ts', 'Running npm test']);
  assert.equal(s1.say, 'Checking the tests');
  assert.equal(statusLine(st), 'Codex is looking into it (running npm test)');
  assert.equal(st.steps.find((s) => s.id === 's2')!.activity.length, 0);
});

test('derive: head activity (not a plan step) shows while planning and is cleared by the plan; activity is capped', () => {
  const planning: RunEvt[] = [{ kind: 'planning', head: 'claude' }, { kind: 'step_activity', id: 'plan', agent: 'claude', act: 'read', label: 'Reading README.md' }];
  assert.equal(statusLine(derive(planning)), 'Claude is planning the work… (reading readme.md)');
  assert.equal(derive([...planning, plan]).headNow, undefined);
  const many: RunEvt[] = [plan, ...Array.from({ length: 100 }, (_, i) => ({ kind: 'step_activity', id: 's1', agent: 'codex', act: 'read', label: `f${i}` }) as RunEvt)];
  const s1 = derive(many).steps.find((s) => s.id === 's1')!;
  assert.equal(s1.activity.length, 60);
  assert.equal(s1.activity[59]!.label, 'f99');
});

test('plainText: markdown links, internal paths and emphasis marks become plain words', () => {
  assert.equal(plainText('Updated [index.html](file:///home/u/p/.tandemrun/worktrees/20261214-ab12/index.html) with **dark mode**.'), 'Updated index.html with dark mode.');
  assert.equal(plainText('Wrote `style.css`\n\n## Notes\n  - done'), 'Wrote style.css Notes - done');
  assert.equal(plainText('See /home/u/p/.tandemrun/worktrees/r1-x/src/a.ts for details'), 'See src/a.ts for details');
  assert.equal(plainText('snake_case_name stays'), 'snake_case_name stays');
  assert.equal(plainText(''), '');
});

test('agentStates: working agents show their latest action; done, waiting and failed are told apart', () => {
  const evs: RunEvt[] = [plan, { kind: 'step_started', id: 's1', agent: 'codex', slot: 'codex:1', mode: 'read', t: 1 },
    { kind: 'step_activity', id: 's1', agent: 'codex', act: 'read', label: 'Reading a.ts', t: 2 }];
  const a = agentStates(derive(evs));
  assert.deepEqual(a.map((x) => [x.agent, x.state]), [['codex', 'working'], ['agy', 'waiting'], ['claude', 'waiting']]);
  assert.equal(a[0]!.now, 'Reading a.ts');
  const fin = agentStates(derive([plan, { kind: 'step_started', id: 's1', agent: 'codex', slot: 'c', mode: 'read' }, { kind: 'step_finished', id: 's1', agent: 'codex', ok: true, status: 'done', summary: 'x', durationMs: 1 },
    { kind: 'step_started', id: 's2', agent: 'agy', slot: 'a', mode: 'write' }, { kind: 'step_finished', id: 's2', agent: 'agy', ok: false, status: 'failed', summary: 'x', durationMs: 1 }]));
  assert.deepEqual(fin.map((x) => x.state), ['done', 'failed', 'waiting']);
  assert.deepEqual([fin[0]!.done, fin[0]!.total], [1, 1]);
});

test('derive: keeps what each agent did and said, in order', () => {
  const st = derive([
    { kind: 'plan', source: 'head', steps: [{ id: 's1', agent: 'codex', mode: 'read', goal: 'look', needs: [] }] },
    { kind: 'step_started', id: 's1', agent: 'codex', slot: 'codex:1', mode: 'read' },
    { kind: 'step_activity', id: 's1', agent: 'codex', act: 'run', label: 'Running ls' },
    { kind: 'step_detail', id: 's1', agent: 'codex', detail: 'result', text: 'a\nb', ok: true },
    { kind: 'step_detail', id: 's1', agent: 'codex', detail: 'change', text: '- x\n+ y' },
    { kind: 'step_message', id: 's1', agent: 'codex', text: 'Two files.' },
  ]);
  assert.deepEqual(st.steps[0]!.feed.map((i) => i.kind), ['act', 'result', 'change', 'say']);
  assert.equal(st.steps[0]!.feed[1]!.ok, true);
});

test('verbosity levels are ordered', () => {
  assert.ok(shows('full', 'detailed') && shows('normal', 'normal') && !shows('quiet', 'normal') && !shows('detailed', 'full'));
});

test('messageText keeps line breaks; plainText turns any markdown link into its label', async () => {
  const { messageText } = await import('../lib/derive.ts');
  assert.equal(messageText('**Ok**\n- [a.ts](/x/.tandemrun/worktrees/r1/a.ts)\n- `b`'), 'Ok\n- a.ts\n- b');
  assert.equal(plainText('see [README.md](/tmp/x/README.md) now'), 'see README.md now');
});
