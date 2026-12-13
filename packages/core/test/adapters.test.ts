import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agy, claude, codex } from '../src/adapters/index.ts';
import type { Adapter, AgentEvent } from '../src/types.ts';

const feed = (a: Adapter, lines: string[]): AgentEvent[] => lines.flatMap((l) => a.parse(l));
const opts = (mode: 'read' | 'write') => ({ prompt: 'p', cwd: '/w', mode, timeoutMs: 1000 });
const slot = (prefix: string[]) => ({ id: 'x', label: 'x', prefix });

test('agy: real stream fixture -> text deltas, usage, done', () => {
  const ev = feed(agy, [
    '{"event":"init","conversation_id":"c1","init":{"cwd":"/x","permission_mode":"always-proceed"}}',
    '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hi! "}}',
    '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"user_input"}}',
    '{"event":"result","result":{"status":"SUCCESS","response":"Hi! ","usage":{"input_tokens":10,"output_tokens":2}}}',
  ]);
  assert.deepEqual(ev[0], { type: 'session', sessionId: 'c1' });
  assert.equal(ev.filter((e) => e.type === 'text').length, 1);
  assert.deepEqual(ev.at(-1), { type: 'done', ok: true, text: 'Hi! ' });
});

test('agy: login prompt becomes a failed done, not agent text', () => {
  const ev = feed(agy, ['Please verify your account in your browser to continue:']);
  assert.equal(ev[0]?.type, 'error');
  assert.deepEqual(ev[1], { type: 'done', ok: false });
});

test('agy: quota failure flags rate_limit', () => {
  const ev = feed(agy, ['{"event":"result","result":{"status":"FAILED","response":"RESOURCE_EXHAUSTED quota"}}']);
  assert.ok(ev.some((e) => e.type === 'rate_limit'));
});

test('agy: always forces explicit mode + sandbox; read can never be accept-edits', () => {
  const r = agy.build(slot(['agy-account', '2']), opts('read')).args;
  assert.ok(r.includes('--sandbox') && r.includes('plan') && !r.includes('accept-edits'));
  const w = agy.build(slot(['agy-account', '2']), opts('write')).args;
  assert.ok(w.includes('accept-edits') && w.includes('--sandbox'));
  assert.ok(!r.includes('--dangerously-skip-permissions') && !w.includes('--dangerously-skip-permissions'));
});

test('codex: real fixture ignores non-fatal skills warning, completes', () => {
  const ev = feed(codex, [
    '{"type":"thread.started","thread_id":"t1"}',
    '{"type":"item.completed","item":{"id":"i0","type":"error","message":"Exceeded skills context budget"}}',
    '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"Hi!"}}',
    '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":1}}',
    'ERROR codex_skills_extension noise',
  ]);
  assert.deepEqual(ev.filter((e) => e.type === 'text'), [{ type: 'text', text: 'Hi!' }]);
  assert.ok(!ev.some((e) => e.type === 'error'));
  assert.deepEqual(ev.at(-1), { type: 'done', ok: true });
});

test('codex: sandbox follows access mode, never bypasses', () => {
  const r = codex.build(slot(['codex']), opts('read')).args;
  assert.equal(r[r.indexOf('--sandbox') + 1], 'read-only');
  const w = codex.build(slot(['codex']), opts('write')).args;
  assert.equal(w[w.indexOf('--sandbox') + 1], 'workspace-write');
  assert.ok(!w.some((a) => /dangerously|bypass|full-auto/.test(a)));
});

test('claude: assistant text, usage/cost and result', () => {
  const ev = feed(claude, [
    '{"type":"system","subtype":"init","session_id":"s1"}',
    '{"type":"assistant","message":{"content":[{"type":"text","text":"Hello"},{"type":"tool_use","name":"Read"}]}}',
    '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}',
    '{"type":"result","subtype":"success","is_error":false,"result":"Hello","total_cost_usd":0.1,"usage":{"input_tokens":2,"cache_read_input_tokens":8,"output_tokens":3}}',
  ]);
  assert.ok(!ev.some((e) => e.type === 'rate_limit'));
  assert.deepEqual(ev.find((e) => e.type === 'usage'), { type: 'usage', inputTokens: 10, outputTokens: 3, costUsd: 0.1 });
  assert.deepEqual(ev.at(-1), { type: 'done', ok: true, text: 'Hello' });
});

test('claude: read mode is tool-restricted, write uses acceptEdits', () => {
  const r = claude.build(slot(['claude']), opts('read')).args.join(' ');
  assert.ok(!/Edit|Write|Bash/.test(r));
  assert.ok(claude.build(slot(['claude']), opts('write')).args.includes('acceptEdits'));
});

test('no built-in adapter ever passes a permission-bypass flag, in any mode, with any settings', () => {
  const bypass = /dangerously|bypass|skip-permissions|full-auto|yolo|--no-sandbox|sandbox.*danger/i;
  for (const ad of [claude, agy, codex]) for (const mode of ['read', 'write'] as const) {
    const c = ad.build(slot(['x']), { prompt: 'p', cwd: '/w', mode, model: 'm', effort: 'high', timeoutMs: 1 });
    assert.ok(!c.args.some((a) => bypass.test(a)), `${ad.id}/${mode}: ${c.args.join(' ')}`);
  }
});
