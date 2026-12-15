import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../src/config.ts';
import { DESIGN_RULES, designAgent, isUiStep, routeDesign } from '../src/design.ts';
import { fallbackPlan, planPrompt } from '../src/plan.ts';
import type { PlanStep } from '../src/plan.ts';

const all = ['claude', 'agy', 'codex'];
const steps: PlanStep[] = [
  { id: 's1', agent: 'codex', mode: 'read', needs: [], goal: 'Research the existing API routes' },
  { id: 's2', agent: 'agy', mode: 'write', needs: ['s1'], goal: 'Build the landing page with a hero and pricing section' },
  { id: 's3', agent: 'agy', mode: 'write', needs: ['s1'], goal: 'Add the database migration for subscribers' },
  { id: 's4', agent: 'codex', mode: 'read', needs: ['s2'], goal: 'Review the page design. Reply APPROVE or REQUEST_CHANGES.' },
];

test('interface steps go to Claude (build and review); backend steps stay where they were', () => {
  const r = routeDesign(steps, 'build a landing page for my product', DEFAULTS, all);
  assert.deepEqual(r.moved, ['s2', 's4']);
  assert.equal(r.steps.find((s) => s.id === 's2')!.agent, 'claude');
  assert.equal(r.steps.find((s) => s.id === 's4')!.agent, 'claude');
  assert.equal(r.steps.find((s) => s.id === 's3')!.agent, 'agy');   // a migration is not design work
  assert.equal(r.steps.find((s) => s.id === 's1')!.agent, 'codex');
});

test('routing can be switched off, and does nothing when Claude is not installed and the head is the weak one', () => {
  assert.deepEqual(routeDesign(steps, 'landing page', { ...DEFAULTS, designRouting: false }, all).moved, []);
  assert.equal(designAgent({ ...DEFAULTS, head: 'codex' }, ['codex', 'agy']), 'codex');
});

test('the goal decides, then the task: a backend step of a UI task is not design work', () => {
  assert.ok(isUiStep('Style the navbar', 'refactor the server'));
  assert.ok(isUiStep('Implement it', 'make a dashboard'));
  assert.ok(!isUiStep('Add an API endpoint for it', 'make a dashboard'));
});

test('the fallback plan builds interfaces with Claude, and the planning prompt asks for a look and feel', () => {
  const p = fallbackPlan('make a portfolio website', DEFAULTS, all);
  assert.equal(p.steps.find((s) => s.mode === 'write')!.agent, 'claude');
  assert.match(planPrompt('x', DEFAULTS, all, ''), /look and feel/);
  assert.match(DESIGN_RULES, /Typography/);
});
