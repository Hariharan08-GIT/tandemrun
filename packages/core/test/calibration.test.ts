import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BENCHMARKS, DEFAULTS, SlotPool, Store, runCalibration, type CalibrationProgress, type TandemrunConfig } from '../src/index.ts';
import { fake, slot, type Ctx } from './helpers.ts';

process.env.TANDEMRUN_DATA = mkdtempSync(join(tmpdir(), 'fcal-'));
const taskOf = (c: Ctx) => BENCHMARKS.find((b) => c.prompt.startsWith(b.prompt))!;
const cfg = (): TandemrunConfig => structuredClone(DEFAULTS);

/** Solves every task correctly. */
const perfect = (c: Ctx) => {
  const t = taskOf(c);
  if (t.mode === 'write') { const [name, body] = Object.entries(t.reference!)[0]!; return { writes: [name, body] as [string, string], reply: 'done' }; }
  const answers: Record<string, string> = {
    'research-config': 'The effective grace period is 5 days, set in src/env.js.',
    'research-callchain': 'handleSignup\ncreateUser\nnotifyUser\nsendEmail',
    'review-bug': 'REQUEST_CHANGES\nIt divides by xs.length - 1 instead of the length.',
    'review-clean': 'APPROVE\nLooks correct.',
  };
  return { reply: answers[t.id]! };
};
/** Writes nothing, answers wrongly, rejects good code. */
const weak = (c: Ctx) => (taskOf(c).mode === 'write' ? { reply: 'I could not do it' } : { reply: 'REQUEST_CHANGES\nlooks wrong. It is 7 days.' });

test('calibration: scores a strong and a weak agent differently; quota errors are not scored as zero', async () => {
  const store = new Store(':memory:');
  const slots = { claude: [slot('claude:1')], codex: [slot('codex:1')], agy: [slot('agy:1')] };
  const progress: CalibrationProgress[] = [];
  const done = await runCalibration(cfg(), { mode: 'quick' }, {
    store, slots, onProgress: (p) => progress.push(p),
    adapters: { claude: fake('claude', perfect), codex: fake('codex', weak), agy: fake('agy', () => ({ quota: true })) },
  });
  assert.equal(done.finished, true);
  assert.equal(done.total, 3 * 4);
  assert.equal(done.done, 12);
  assert.ok(progress.some((p) => p.running.length > 0), 'progress reports running tasks');

  const sc = store.getScores();
  for (const skill of ['code', 'bugfix', 'research', 'review']) assert.equal(sc.claude!.skills[skill]!.score, 1, `claude ${skill}`);
  assert.ok(sc.codex!.skills.code!.score === 0 && sc.codex!.skills.research!.score === 0);
  assert.equal(sc.agy!.errors, 4, 'quota-limited agent has errors, not zero scores');
  assert.deepEqual(sc.agy!.skills, {}, 'no scores for an agent that never answered');
});

test('calibration: records the model/effort measured, and flags scores stale when settings change', async () => {
  const store = new Store(':memory:');
  const c = cfg(); c.agents.claude = { model: 'opus', effort: 'high' };
  const seen: Ctx[] = [];
  await runCalibration(c, { mode: 'quick', agents: ['claude'] }, {
    store, slots: { claude: [slot('claude:1')] },
    adapters: { claude: fake('claude', (x) => { seen.push(x); return perfect(x); }), agy: fake('agy', () => ({})), codex: fake('codex', () => ({})) },
  });
  assert.ok(seen.every((x) => x.model === 'opus' && x.effort === 'high'), 'configured model/effort were used');
  assert.equal(store.getScores({ claude: { model: 'opus', effort: 'high' } }).claude!.stale, false);
  assert.equal(store.getScores({ claude: { model: 'sonnet', effort: 'high' } }).claude!.stale, true);
  assert.equal(store.getScores({ claude: { model: 'opus', effort: 'low' } }).claude!.stale, true);
});

test('calibration: recent results are averaged (up to 3) so one bad run cannot swing a score', async () => {
  const store = new Store(':memory:');
  const run = (fn: (c: Ctx) => any) => runCalibration(cfg(), { mode: 'quick', agents: ['claude'] }, { store, slots: { claude: [slot('claude:1')] },
    adapters: { claude: fake('claude', fn), agy: fake('agy', () => ({})), codex: fake('codex', () => ({})) } });
  await run(perfect); await run(perfect); await run(weak);                 // two good runs, then one bad one
  const s = store.getScores().claude!.skills.code!;
  assert.ok(Math.abs(s.score - 2 / 3) < 1e-9, `mean of 1,1,0 (got ${s.score})`);
  assert.equal(s.samples, 3);
  await run(perfect);                                                     // window is now: bad, good, good... newest three = good, bad, good
  assert.ok(Math.abs(store.getScores().claude!.skills.code!.score - 2 / 3) < 1e-9);
  await run(perfect); await run(perfect);                                 // the bad run finally ages out of the window of 3
  assert.equal(store.getScores().claude!.skills.code!.score, 1);
});

test('calibration: only results measured with the same model/effort are averaged together', async () => {
  const store = new Store(':memory:');
  const go = (model: string, fn: (c: Ctx) => any) => { const c = cfg(); c.agents.claude = { model, effort: '' };
    return runCalibration(c, { mode: 'quick', agents: ['claude'] }, { store, slots: { claude: [slot('claude:1')] }, adapters: { claude: fake('claude', fn), agy: fake('agy', () => ({})), codex: fake('codex', () => ({})) } }); };
  await go('small', weak); await go('big', perfect);
  assert.equal(store.getScores().claude!.skills.code!.score, 1, 'the weak small-model run is not mixed into the big-model score');
});

test('calibration: aborting stops further tasks and kills the running agent', async () => {
  const store = new Store(':memory:');
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 500);
  const t0 = Date.now();
  const done = await runCalibration(cfg(), { mode: 'full', agents: ['claude'] }, {
    store, slots: { claude: [slot('claude:1')] }, signal: ac.signal,
    adapters: { claude: fake('claude', () => ({ hang: true })), agy: fake('agy', () => ({})), codex: fake('codex', () => ({})) },
  });
  assert.ok(Date.now() - t0 < 8000);
  assert.equal(done.cancelled, true);
  assert.ok(done.done < done.total);
  assert.deepEqual(store.getScores().claude?.skills ?? {}, {});
});

test('calibration: multiple slots of one agent fail over on quota', async () => {
  const store = new Store(':memory:');
  const slots = { claude: [slot('agy:1'), slot('agy:2')] };
  const done = await runCalibration(cfg(), { mode: 'quick', agents: ['claude'] }, {
    store, slots, pool: new SlotPool(slots, store),
    adapters: { claude: fake('claude', (c) => (c.slot.id === 'agy:1' ? { quota: true } : perfect(c))), agy: fake('agy', () => ({})), codex: fake('codex', () => ({})) },
  });
  assert.ok(done.outcomes.every((o) => o.status === 'ok' && o.slot === 'agy:2'));
});
