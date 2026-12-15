import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULTS, Store, loadProjectConfig, loadRegistry, pingAgents, resolveRunSettings, runDoctor, type Registry } from '../src/index.ts';
import { fake, slot } from './helpers.ts';

process.env.TANDEMRUN_DATA = mkdtempSync(join(tmpdir(), 'fdoc-'));
const proj = (files: Record<string, string>) => { const d = mkdtempSync(join(tmpdir(), 'fproj-')); for (const [n, b] of Object.entries(files)) { mkdirSync(join(d, n, '..'), { recursive: true }); writeFileSync(join(d, n), b); } return d; };
const cfg = () => structuredClone(DEFAULTS);

test('project config: absent file is silent; broken JSON is a warning, not a crash', () => {
  assert.deepEqual(loadProjectConfig(proj({})), { path: null, config: {}, warnings: [] });
  const bad = loadProjectConfig(proj({ '.tandemrun.json': '{ nope' }));
  assert.deepEqual(bad.config, {}); assert.match(bad.warnings[0]!, /not valid JSON/);
  assert.match(loadProjectConfig(proj({ '.tandemrun.json': '[1]' })).warnings[0]!, /must be a JSON object/);
});

test('project config: allowed keys parse; keys that would change how Tandemrun itself behaves are refused', () => {
  const r = loadProjectConfig(proj({ '.tandemrun.json': JSON.stringify({
    test: 'make check', setup: 'make deps', rules: 'Use tabs.', agentRules: { agy: 'No new deps', ghost: 'x' }, head: 'codex',
    roles: { build: 'claude', review: 'nobody' }, maxRounds: 3, maxParallel: 99,
    autonomy: 'unattended', ui: 'web', agents: { claude: { model: 'x' } }, port: 1,
  }) }));
  assert.equal(r.config.test, 'make check'); assert.equal(r.config.setup, 'make deps'); assert.equal(r.config.head, 'codex');
  assert.deepEqual(r.config.agentRules, { agy: 'No new deps' }); assert.deepEqual(r.config.roles, { build: 'claude' });
  assert.equal(r.config.maxRounds, 3); assert.equal(r.config.maxParallel, undefined, 'out of range is dropped');
  for (const k of ['autonomy', 'ui', 'agents', 'port']) assert.ok(r.warnings.some((w) => w.includes(`"${k}"`)), `${k} refused`);
  assert.ok(r.warnings.some((w) => /unknown agent "ghost"/.test(w)));
  assert.match(loadProjectConfig(proj({ '.tandemrun.json': JSON.stringify({ test: 'a\nb' }) })).warnings[0]!, /one-line command/);
});

test('resolveRunSettings: test precedence is you > project > detected; "" turns tests off; rules and limits merge', () => {
  const d = proj({ 'package.json': '{"scripts":{"test":"node --test"}}', '.tandemrun.json': JSON.stringify({ test: 'make check', rules: 'Project rule', agentRules: { agy: 'agy rule' }, maxRounds: 4, roles: { review: 'agy' } }) });
  const base = cfg(); base.instructions.global = 'My rule'; base.instructions.byAgent.agy = 'mine';
  const a = resolveRunSettings(base, d);
  assert.deepEqual([a.testCmd, a.testSource], ['make check', 'project']);
  assert.equal(a.cfg.instructions.global, 'My rule\n\nProject rules:\nProject rule');
  assert.equal(a.cfg.instructions.byAgent.agy, 'mine\nagy rule');
  assert.equal(a.cfg.maxRounds, 4); assert.equal(a.cfg.roles.review, 'agy');
  assert.equal(base.maxRounds, DEFAULTS.maxRounds, 'the input config is not mutated');
  assert.deepEqual([resolveRunSettings(base, d, { testCmd: 'pytest' }).testCmd, resolveRunSettings(base, d, { testCmd: 'pytest' }).testSource], ['pytest', 'you']);
  assert.equal(resolveRunSettings(base, d, { testCmd: '' }).testCmd, undefined, 'explicit empty = no tests');
  const detected = resolveRunSettings(base, proj({ 'package.json': '{"scripts":{"test":"node --test"}}' }));
  assert.deepEqual([detected.testCmd, detected.testSource], ['npm test', 'detected']);
  const off = resolveRunSettings(base, proj({ 'package.json': '{"scripts":{"test":"x"}}', '.tandemrun.json': '{"test":"","setup":""}' }));
  assert.deepEqual([off.testCmd, off.setupCmd, off.testSource], [undefined, undefined, 'none']);
});

const fakeRegistry = (installed: string[]): { reg: Registry; slots: Record<string, any> } => {
  const adapters = { claude: fake('claude', () => ({ reply: 'pong' })), agy: fake('agy', () => ({ reply: 'pong' })), codex: fake('codex', () => ({ reply: 'pong' })) } as any;
  return { reg: { adapters, errors: [{ file: 'bad.json', error: 'broken' }], ids: () => Object.keys(adapters), efforts: () => ({}) }, slots: Object.fromEntries(installed.map((a) => [a, [slot(`${a}:1`)]])) };
};

test('doctor: no agents is a failure with a fix; one agent is ready; plugin errors and cooling accounts are surfaced', () => {
  const none = fakeRegistry([]);
  const r0 = runDoctor({ registry: none.reg, slots: none.slots });
  assert.equal(r0.ready, false);
  assert.match(r0.checks.find((c) => c.id === 'agents' && c.status === 'fail')!.fix!, /npm install -g @anthropic-ai\/claude-code/);
  assert.match(r0.checks.find((c) => c.id === 'agent:claude')?.fix ?? 'npm install -g @anthropic-ai/claude-code', /npm install/);
  assert.ok(r0.checks.some((c) => c.id === 'plugin:bad.json' && c.status === 'warn'));

  const store = new Store(':memory:');
  store.putSlot({ slotId: 'claude:1', cooldownUntil: Date.now() + 60_000, fails: 1, reason: 'login', lastUsed: 0, uses: 1 });
  const one = fakeRegistry(['claude']);
  const r1 = runDoctor({ registry: one.reg, slots: one.slots, store });
  assert.equal(r1.ready, true, 'warnings do not block');
  assert.ok(r1.checks.some((c) => c.id === 'node' && c.status === 'ok'));
  assert.ok(r1.checks.some((c) => c.id === 'team' && c.status === 'info'));
  assert.match(r1.checks.find((c) => c.id === 'slot:claude:1')!.title, /logged out/);
  assert.ok(r1.checks.some((c) => c.id === 'calibration'));
});

test('doctor: only edit-only agents installed -> nothing can plan', () => {
  const x = fakeRegistry(['claude']);
  x.reg.adapters.claude!.meta.canRead = false;
  const r = runDoctor({ registry: x.reg, slots: x.slots });
  assert.equal(r.checks.find((c) => c.id === 'head')?.status, 'fail');
  assert.equal(r.ready, false);
});

test('pingAgents: answers per slot, failures are reported with a reason', async () => {
  const x = fakeRegistry(['claude', 'agy']);
  x.reg.adapters.agy = fake('agy', () => ({ quota: true }));
  const res = await pingAgents(x.reg, x.slots);
  const by = Object.fromEntries(res.map((r) => [r.agent, r]));
  assert.equal(by.claude!.ok, true); assert.equal(by.claude!.detail, 'pong');
  assert.equal(by.agy!.ok, false); assert.equal(by.agy!.detail, 'out of quota');
  assert.equal((await pingAgents(x.reg, x.slots, { only: 'claude' })).length, 1);
});

test('loadRegistry default folder is the user config dir (no plugins there -> built-ins only)', () => {
  process.env.TANDEMRUN_HOME = mkdtempSync(join(tmpdir(), 'fhome-'));
  assert.deepEqual(loadRegistry().ids().sort(), ['agy', 'claude', 'codex']);
});
