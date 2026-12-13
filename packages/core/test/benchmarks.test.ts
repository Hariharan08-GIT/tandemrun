import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BENCHMARKS, SKILLS, benchmarksFor, scoreNormalized, writeFiles } from '../src/benchmarks.ts';

const fresh = (files: Record<string, string>) => { const d = mkdtempSync(join(tmpdir(), 'bench-')); writeFiles(d, files); return d; };

test('benchmarks: ids unique, every skill covered, quick = one per skill', () => {
  assert.equal(new Set(BENCHMARKS.map((b) => b.id)).size, BENCHMARKS.length);
  for (const s of SKILLS) assert.ok(BENCHMARKS.some((b) => b.skill === s && b.quick), `quick covers ${s}`);
  assert.equal(benchmarksFor('quick').length, SKILLS.length);
  assert.ok(benchmarksFor('full').length > benchmarksFor('quick').length);
});

for (const b of BENCHMARKS.filter((x) => x.mode === 'write')) {
  test(`benchmark ${b.id}: the starter scores low and a correct reference scores 100% (so it is fair and solvable)`, async () => {
    const pristine = fresh(b.files);
    const stub = await scoreNormalized(b, fresh(b.files), '', pristine);
    assert.equal(stub.score, 0, `an unmodified starter must score 0 after normalisation (${stub.detail})`);
    const solved = await scoreNormalized(b, fresh({ ...b.files, ...b.reference }), '', pristine);
    assert.equal(solved.score, 1, solved.detail);
  });
  test(`benchmark ${b.id}: starter alone is not mostly passing (raw < 50%)`, async () => {
    assert.ok((await b.score({ dir: fresh(b.files), answer: '' })).score < 0.5);
  });
}

test('benchmark scoring: research answers (right, outdated decoy, partial)', async () => {
  const cfg = BENCHMARKS.find((b) => b.id === 'research-config')!;
  const s = (answer: string) => cfg.score({ dir: '', answer });
  assert.equal((await s('The effective grace period is 5 days, set in src/env.js.')).score, 1);
  assert.equal((await s('It is 7 days according to the README.')).score, 0);
  assert.equal((await s('5 days.')).score, 0.5);
  const chain = BENCHMARKS.find((b) => b.id === 'research-callchain')!;
  const c = (answer: string) => chain.score({ dir: '', answer });
  assert.equal((await c('handleSignup\ncreateUser\nnotifyUser\nsendEmail')).score, 1);
  assert.ok(Math.abs((await c('sendEmail\nnotifyUser\ncreateUser\nhandleSignup')).score - 0.8) < 1e-9);
  assert.equal((await c('handleSignup, createUser')).score, 0.5);
  assert.equal((await c('Path from the route handler down to sendEmail:\n1. handleSignup\n2. createUser\n3. notifyUser\n4. sendEmail')).score, 1, 'an early mention of sendEmail in the intro must not count as out of order');
});

test('benchmark scoring: review verdicts', async () => {
  const bug = BENCHMARKS.find((b) => b.id === 'review-bug')!;
  const clean = BENCHMARKS.find((b) => b.id === 'review-clean')!;
  assert.equal((await bug.score({ dir: '', answer: 'REQUEST_CHANGES\naverage divides by length - 1' })).score, 1);
  assert.equal((await bug.score({ dir: '', answer: 'REQUEST_CHANGES\nstyle nits only' })).score, 0.4);
  assert.equal((await bug.score({ dir: '', answer: 'APPROVE\nlooks fine' })).score, 0);
  assert.equal((await clean.score({ dir: '', answer: 'APPROVE\nfine' })).score, 1);
  assert.equal((await clean.score({ dir: '', answer: 'REQUEST_CHANGES\nno' })).score, 0);
});

test('benchmark scoring: a solution that crashes scores 0 with a reason, never throws', async () => {
  const b = BENCHMARKS.find((x) => x.id === 'code-roman')!;
  const r = await b.score({ dir: fresh({ ...b.files, 'roman.js': 'throw new Error("boom")' }), answer: '' });
  assert.equal(r.score, 0);
});

test('hard benchmarks: only in the full set; research-retry and review-subtle scoring', async () => {
  const quick = new Set(benchmarksFor('quick').map((b) => b.id));
  for (const id of ['code-calc', 'bugfix-dates', 'research-retry', 'review-subtle']) assert.ok(!quick.has(id) && benchmarksFor('full').some((b) => b.id === id), id);
  const retry = BENCHMARKS.find((b) => b.id === 'research-retry')!;
  const r = (answer: string) => retry.score({ dir: '', answer });
  assert.equal((await r('200 * 2^4 = 3200, capped at 3000, so 3000 ms.')).score, 1);
  assert.equal((await r('200 * 2^4 = 3200 ms.')).score, 0.3);
  assert.equal((await r('3^4*200 = 16200, capped to 5000')).score, 0);
  const sub = BENCHMARKS.find((b) => b.id === 'review-subtle')!;
  const q = (answer: string) => sub.score({ dir: '', answer });
  assert.equal((await q('REQUEST_CHANGES\nsort() without a comparator sorts lexicographically, and it mutates the input.')).score, 1);
  assert.equal((await q('REQUEST_CHANGES\nsort() sorts as strings: use (a, b) => a - b')).score, 0.8);
  assert.equal((await q('APPROVE\nlooks fine')).score, 0);
});
