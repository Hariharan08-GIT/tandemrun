import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, extractJson, fallbackPlan, validateDecision, validatePlan } from '../src/index.ts';

const R = { available: ['claude', 'agy', 'codex'] as const, maxSteps: 6 };
const rules = { available: [...R.available], maxSteps: R.maxSteps };
const good = { steps: [
  { id: 's1', agent: 'codex', mode: 'read', goal: 'research', needs: [] },
  { id: 's2', agent: 'agy', mode: 'write', goal: 'build', needs: ['s1'] },
  { id: 's3', agent: 'claude', mode: 'read', goal: 'review', needs: ['s2'] }] };

test('extractJson: plain, fenced, and chatty replies', () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('Sure!\n```json\n{"a":{"b":"}"}}\n```\nDone'), { a: { b: '}' } });
  assert.deepEqual(extractJson('Here you go: {"x":[1,2]} hope that helps'), { x: [1, 2] });
  assert.throws(() => extractJson('no json here'));
});

test('validatePlan: accepts a good plan', () => {
  const v = validatePlan(good, rules);
  assert.ok(v.ok && v.value.steps.length === 3);
});

test('validatePlan: rejects unknown agent, forward refs, dupes, no writer, too many, bad mode', () => {
  const bad = (steps: unknown[]) => validatePlan({ steps }, rules);
  const s = (o: object) => ({ id: 's1', agent: 'agy', mode: 'write', goal: 'g', needs: [], ...o });
  assert.match((bad([s({ agent: 'gpt' })]) as any).error, /not available/);
  assert.match((bad([s({ needs: ['s9'] })]) as any).error, /EARLIER/);
  assert.match((bad([s({}), s({})]) as any).error, /duplicate/);
  assert.match((bad([s({ mode: 'read' })]) as any).error, /no "write"/);
  assert.match((bad([s({ mode: 'exec' })]) as any).error, /mode/);
  assert.match((bad([s({ goal: '' })]) as any).error, /goal/);
  assert.match((bad(Array.from({ length: 7 }, (_, i) => s({ id: `s${i}` }))) as any).error, /too many/);
  assert.match((bad([s({ id: 'a b!' })]) as any).error, /bad id/);
  assert.equal(validatePlan({}, rules).ok, false);
});

test('validateDecision: done / give_up / add_steps referencing existing ids', () => {
  assert.deepEqual(validateDecision({ action: 'done', reason: 'ok' }, rules), { ok: true, value: { action: 'done', reason: 'ok' } });
  const add = validateDecision({ action: 'add_steps', reason: 'fix', steps: [{ id: 'f1', agent: 'agy', mode: 'write', goal: 'fix', needs: ['s2'] }] },
    { ...rules, existingIds: ['s1', 's2', 's3'] });
  assert.ok(add.ok);
  assert.equal(validateDecision({ action: 'add_steps', steps: [{ id: 's1', agent: 'agy', mode: 'write', goal: 'x' }] }, { ...rules, existingIds: ['s1'] }).ok, false);
  assert.equal(validateDecision({ action: 'explode' }, rules).ok, false);
});

test('fallbackPlan: valid, uses roles, substitutes missing agents', () => {
  const p = fallbackPlan('t', DEFAULTS, ['claude', 'agy']); // codex missing -> research falls to head (claude)
  assert.equal(p.steps[0]!.agent, 'claude');
  assert.ok(validatePlan(p, { available: ['claude', 'agy'], maxSteps: 6 }).ok);
});
