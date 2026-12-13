import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULTS, SlotPool, Store, bestAgent, detectAll, fallbackPlan, genericAdapter, loadRegistry, parseAgentSpec, runAgent, runCalibration, runTask,
  validateConfigPatch, validatePlan, withAgents, type AgentSpec,
} from '../src/index.ts';
import { PLAN, fake, makeRepo, slot, step } from './helpers.ts';

const ok = (raw: object) => { const v = parseAgentSpec(raw); assert.ok(v.ok, v.ok ? '' : v.error); return (v as { spec: AgentSpec }).spec; };
const bad = (raw: object) => { const v = parseAgentSpec(raw); assert.equal(v.ok, false); return (v as { error: string }).error; };
const base = { id: 'tiny', label: 'Tiny', detect: 'node', command: ['node', 'agent.js', '{prompt}'], read: ['--read'], write: ['--write'] };

test('spec validation: accepts a minimal agent; rejects built-in ids, shells, missing prompt, missing read declaration', () => {
  ok(base);
  assert.match(bad({ ...base, id: 'claude' }), /built-in/);
  assert.match(bad({ ...base, id: 'Bad Id' }), /"id"/);
  for (const sh of ['sh', 'bash', '/bin/zsh', 'cmd.exe', 'powershell']) assert.match(bad({ ...base, command: [sh, '-c', '{prompt}'] }), /shell/);
  assert.match(bad({ ...base, command: ['node', 'a.js'] }), /\{prompt\}/);
  assert.match(bad({ ...base, promptVia: 'stdin' }), /cannot be used with promptVia/);
  const noRead = { ...base } as any; delete noRead.read;
  assert.match(bad(noRead), /"read" is required/);
  assert.ok(parseAgentSpec({ ...base, read: null }).ok, 'null read is allowed (edit-only agent)');
  assert.match(bad({ ...base, env: { 'bad-key': 'x' } }), /env/);
  assert.match(bad({ ...base, efforts: ['--evil'] }), /efforts/);
  assert.match(bad({ ...base, output: { format: 'jsonl' } }), /jsonl output needs/);
  assert.match(bad({ ...base, detect: 'two words' }), /detect/);
  assert.match(bad('nope' as any), /object/);
});

test('generic adapter builds args: prompt, mode args, model/effort, slot env, token placement', () => {
  const a = genericAdapter(ok({ ...base, model: ['--model', '{model}'], effort: ['--effort', '{effort}'], efforts: ['low', 'high'], env: { A: '1' }, slots: [{ label: 'work', env: { KEY: 'w' } }, { label: 'home', env: { KEY: 'h' } }] }));
  const s = { id: 'tiny:2', label: 'home', prefix: [], env: { KEY: 'h' } };
  const r = a.build(s, { prompt: 'do it', cwd: '/w', mode: 'read', model: 'm1', effort: 'low', timeoutMs: 1 });
  assert.equal(r.cmd, 'node');
  assert.deepEqual(r.args, ['agent.js', 'do it', '--read', '--model', 'm1', '--effort', 'low']);
  assert.deepEqual(r.env, { A: '1', KEY: 'h' });
  assert.equal(r.stdin, null);
  assert.deepEqual(a.build(s, { prompt: 'p', cwd: '/w', mode: 'write', timeoutMs: 1 }).args, ['agent.js', 'p', '--write']);
  // explicit placement + stdin
  const b = genericAdapter(ok({ ...base, command: ['node', 'a.js', '{mode_args}', '{model_args}'], promptVia: 'stdin', model: ['-m', '{model}'] }));
  const rb = b.build(s, { prompt: 'via stdin', cwd: '/w', mode: 'write', model: 'x', timeoutMs: 1 });
  assert.deepEqual(rb.args, ['a.js', '--write', '-m', 'x']);
  assert.equal(rb.stdin, 'via stdin');
  // the prompt is a single argv element, so it can never be interpreted by a shell
  const evil = 'x"; rm -rf / #';
  assert.equal(a.build(s, { prompt: evil, cwd: '/w', mode: 'write', timeoutMs: 1 }).args[1], evil);
});

test('generic adapter: a read-less agent refuses read mode and reports canRead=false', () => {
  const a = genericAdapter(ok({ ...base, read: null }));
  assert.equal(a.meta.canRead, false);
  assert.throws(() => a.build(slot('x'), { prompt: 'p', cwd: '/w', mode: 'read', timeoutMs: 1 }), /cannot run read-only/);
});

test('generic adapter parsing: text lines, and jsonl with when/path/done', () => {
  const t = genericAdapter(ok(base));
  assert.deepEqual(t.parse('hello'), [{ type: 'text', text: 'hello\n' }]);
  assert.equal(t.okOnExit, true);
  const j = genericAdapter(ok({ ...base, output: { format: 'jsonl', text: { when: { type: 'msg' }, path: 'data.text' }, done: { when: { type: 'end' }, okPath: 'status', okEquals: 'success', textPath: 'final' } } }));
  assert.equal(j.okOnExit, false);
  assert.deepEqual(j.parse('{"type":"msg","data":{"text":"hi"}}'), [{ type: 'text', text: 'hi' }]);
  assert.deepEqual(j.parse('{"type":"other","data":{"text":"ignored"}}'), []);
  assert.deepEqual(j.parse('{"type":"end","status":"success","final":"all done"}'), [{ type: 'done', ok: true, text: 'all done' }]);
  assert.deepEqual(j.parse('{"type":"end","status":"error"}'), [{ type: 'done', ok: false, text: undefined }]);
  assert.deepEqual(j.parse('not json'), []);
});

test('runner: a plain-text custom agent succeeds on exit 0; a quota failure on stderr counts as a rate limit', async () => {
  const run = (script: string) => runAgent(genericAdapter(ok({ ...base, command: [process.execPath, '-e', script, '{prompt}'], read: [], write: [] })),
    { id: 'tiny:1', label: 't', prefix: [] }, { prompt: 'q', cwd: tmpdir(), mode: 'write', timeoutMs: 10_000 });
  const good = await run('console.log("the answer is 42")');
  assert.equal(good.ok, true); assert.match(good.text, /42/);
  const quota = await run('console.error("Error: 429 rate limit exceeded"); process.exit(1)');
  assert.equal(quota.ok, false); assert.equal(quota.rateLimited, true);
  const broken = await run('process.exit(3)');
  assert.equal(broken.ok, false); assert.equal(broken.rateLimited, false);
});

test('registry: loads valid plugins, reports broken ones, never crashes, ignores duplicates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agents-'));
  writeFileSync(join(dir, 'tiny.json'), JSON.stringify(base));
  writeFileSync(join(dir, 'broken.json'), '{ not json');
  writeFileSync(join(dir, 'claude.json'), JSON.stringify({ ...base, id: 'claude' }));
  writeFileSync(join(dir, 'dupe.json'), JSON.stringify(base));
  writeFileSync(join(dir, 'notes.txt'), 'ignored');
  const reg = loadRegistry(dir);
  assert.deepEqual(reg.ids().sort(), ['agy', 'claude', 'codex', 'tiny']);
  assert.equal(reg.adapters.tiny!.meta.custom, true);
  assert.equal(reg.adapters.claude!.meta.custom, undefined, 'a plugin cannot replace a built-in');
  assert.deepEqual(reg.errors.map((e) => e.file).sort(), ['broken.json', 'claude.json', 'tiny.json']);
  const det = await detectAll({ tiny: reg.adapters.tiny! });
  assert.equal(det[0]!.slots.length, 1, 'detected because "node" is on PATH');
  assert.equal(loadRegistry(join(dir, 'missing')).ids().length, 3, 'missing folder is fine');
});

test('config: custom agent ids are accepted once known; their efforts come from the plugin; withAgents fills defaults', () => {
  const reg = loadRegistry((() => { const d = mkdtempSync(join(tmpdir(), 'agents-')); writeFileSync(join(d, 't.json'), JSON.stringify({ ...base, efforts: ['fast', 'deep'] })); return d; })());
  const known = { ids: reg.ids(), efforts: reg.efforts() };
  const cfg = withAgents(structuredClone(DEFAULTS), reg.adapters);
  assert.deepEqual(cfg.agents.tiny, { model: '', effort: '' });
  assert.match(cfg.strengths.tiny!, /custom agent/);
  assert.ok(validateConfigPatch({ agents: { tiny: { effort: 'deep', model: 'm-1' } }, head: 'tiny', roles: { build: 'tiny' }, instructions: { byAgent: { tiny: 'be brief' } } }, cfg, known).ok);
  assert.equal(validateConfigPatch({ agents: { tiny: { effort: 'high' } } }, cfg, known).ok, false, 'effort must be one the plugin declares');
  assert.equal(validateConfigPatch({ agents: { ghost: { model: 'x' } } }, cfg, known).ok, false, 'unknown ids still rejected');
  assert.equal(validateConfigPatch({ agents: { tiny: { effort: 'deep' } } }, cfg).ok, false, 'without the registry only built-ins are known');
});

test('edit-only agents: plan validation rejects read steps for them; fallback plan and best-agent avoid them', () => {
  const canRead = (a: string) => a !== 'tiny';
  const rules = { available: ['claude', 'tiny'], maxSteps: 6, canRead };
  const r = validatePlan({ steps: [{ id: 's1', agent: 'tiny', mode: 'read', goal: 'research', needs: [] }, { id: 's2', agent: 'tiny', mode: 'write', goal: 'x', needs: [] }] }, rules);
  assert.equal(r.ok, false); assert.match((r as { error: string }).error, /cannot run read-only/);
  assert.ok(validatePlan({ steps: [{ id: 's1', agent: 'claude', mode: 'read', goal: 'r', needs: [] }, { id: 's2', agent: 'tiny', mode: 'write', goal: 'x', needs: ['s1'] }] }, rules).ok);
  const cfg = structuredClone(DEFAULTS); cfg.roles = { research: 'tiny', build: 'tiny', review: 'tiny' };
  const plan = fallbackPlan('t', cfg, ['claude', 'tiny'], undefined, canRead);
  assert.deepEqual(plan.steps.map((s) => [s.mode, s.agent]), [['read', 'claude'], ['write', 'tiny'], ['read', 'claude']]);
  assert.equal(bestAgent('review', cfg, ['claude', 'tiny'], undefined, canRead), 'claude');
});

test('END TO END: a custom plugin agent (a real subprocess) does the build step in a full run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agents-'));
  const script = join(dir, 'tinybot.js');
  writeFileSync(script, `
    const fs = require('fs'); const args = process.argv.slice(2);
    if (args.includes('--write')) { fs.writeFileSync('built-by-tinybot.txt', 'prompt was: ' + args[0].slice(0, 40)); console.log('tinybot wrote the file'); }
    else console.log('tinybot read-only answer');`);
  writeFileSync(join(dir, 'tinybot.json'), JSON.stringify({ id: 'tinybot', label: 'TinyBot', detect: 'node', command: [process.execPath, script, '{prompt}'], read: null, write: ['--write'] }));
  const reg = loadRegistry(dir);
  const { repo, g } = makeRepo();
  const store = new Store(':memory:');
  const slots = { claude: [slot('claude:1')], tinybot: [slot('tinybot:1')] };
  const cfg = structuredClone(DEFAULTS); cfg.useCalibration = false;
  const report = await runTask(cfg, { task: 'build a thing', repoDir: repo, testCmd: 'test -f built-by-tinybot.txt' }, {
    store, slots, pool: new SlotPool(slots, store),
    adapters: { ...reg.adapters, claude: fake('claude', (c) => (/Plan the work/.test(c.prompt) ? { reply: PLAN([step('s1', 'tinybot', 'write'), step('s2', 'claude', 'read', ['s1'])]) } : { reply: 'APPROVE' })) },
  });
  assert.equal(report.ok, true, report.reason);
  assert.equal(report.steps[0]!.agent, 'tinybot');
  assert.equal(report.steps[0]!.changed, true);
  assert.match(g('show', `${report.branch}:built-by-tinybot.txt`), /prompt was: You are step "s1"/);
});

test('calibration: an edit-only agent is measured only on editing tasks', async () => {
  const store = new Store(':memory:');
  const edit = genericAdapter(ok({ ...base, read: null, command: [process.execPath, '-e', 'console.log("done")', '{prompt}'], write: [] }));
  const done = await runCalibration(structuredClone(DEFAULTS), { mode: 'quick', agents: ['tiny'] }, {
    store, slots: { tiny: [slot('tiny:1')] }, adapters: { tiny: edit, claude: fake('claude', () => ({})), agy: fake('agy', () => ({})), codex: fake('codex', () => ({})) } as any,
  });
  assert.equal(done.total, 2, 'quick = code + bugfix (the two editing tasks); research/review skipped');
  assert.ok(done.outcomes.every((o) => ['code', 'bugfix'].includes(o.skill)));
});
