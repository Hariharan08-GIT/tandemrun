import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { runAgent, type Adapter } from '../src/index.ts';
import { fake, slot } from './helpers.ts';

test('runner: kernel kills a hung agent at the timeout', async () => {
  const r = await runAgent(fake('agy', () => ({ hang: true })), slot('agy:1'), { prompt: '', cwd: tmpdir(), mode: 'read', timeoutMs: 400 });
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
  assert.ok(r.durationMs < 3000);
});

test('runner: stall watcher kills a silent agent long before the hard timeout', async () => {
  const silent: Adapter = { id: 'agy', meta: { label: 'x', efforts: [], canRead: true, strengths: '' }, detect: async () => [], parse: () => [],
    build: () => ({ cmd: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], stdin: null }) };
  const r = await runAgent(silent, slot('agy:1'), { prompt: '', cwd: tmpdir(), mode: 'read', timeoutMs: 20_000, stallMs: 300 });
  assert.equal(r.stalled, true);
  assert.equal(r.timedOut, false);
  assert.ok(r.durationMs < 3000);
  assert.ok(r.events.some((e) => e.type === 'error' && /stalled/.test(e.message)));
});

test('runner: output keeps the stall timer alive', async () => {
  const chatty: Adapter = { id: 'agy', meta: { label: 'x', efforts: [], canRead: true, strengths: '' }, detect: async () => [], parse: (l) => (l === 'end' ? [{ type: 'done', ok: true }] : []),
    build: () => ({ cmd: process.execPath, args: ['-e', 'let n=0;const i=setInterval(()=>{console.log("tick");if(++n==6){console.log("end");clearInterval(i)}},100)'], stdin: null }) };
  const r = await runAgent(chatty, slot('agy:1'), { prompt: '', cwd: tmpdir(), mode: 'read', timeoutMs: 20_000, stallMs: 400 });
  assert.equal(r.ok, true);
  assert.equal(r.stalled, false);
});
