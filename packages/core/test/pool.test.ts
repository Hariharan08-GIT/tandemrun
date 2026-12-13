import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PoolExhausted, SlotPool } from '../src/pool.ts';
import { Store } from '../src/store.ts';
import type { Slot } from '../src/types.ts';

const mk = (n: number): Slot[] => Array.from({ length: n }, (_, i) => ({ id: `agy:${i + 1}`, label: `a${i + 1}`, prefix: ['x'] }));
let t = 1_000_000;
const clock = { now: () => t };

test('pool: spreads parallel work across distinct slots, least-recently-used first', async () => {
  t = 1_000_000;
  const p = new SlotPool({ agy: mk(3) }, undefined, clock);
  const a = await p.acquire('agy'); t += 10; const b = await p.acquire('agy'); t += 10; const c = await p.acquire('agy');
  assert.deepEqual([a, b, c].map((l) => l.slot.id), ['agy:1', 'agy:2', 'agy:3']);
  p.release(a, 'ok'); p.release(b, 'ok'); p.release(c, 'ok');
  t += 10; // next acquisition rotates to the least recently used (agy:1), not always agy:1... then 2
  assert.equal((await p.acquire('agy')).slot.id, 'agy:1');
});

test('pool: a busy-only pool queues the caller until a slot is released', async () => {
  t = 1_000_000;
  const p = new SlotPool({ agy: mk(1) }, undefined, clock);
  const a = await p.acquire('agy');
  let got = '';
  const pending = p.acquire('agy', 60_000).then((l) => { got = l.slot.id; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(got, '');
  p.release(a, 'ok'); await pending;
  assert.equal(got, 'agy:1');
});

test('pool: quota puts a slot on exponential cooldown and others take over', async () => {
  t = 1_000_000;
  const p = new SlotPool({ agy: mk(2) }, undefined, clock);
  const a = await p.acquire('agy'); p.release(a, 'quota');            // agy:1 cools 5 min
  assert.equal((await p.acquire('agy')).slot.id, 'agy:2');
  t += 5 * 60_000 + 1;
  const back = await p.acquire('agy');                                 // cooldown over -> agy:1 usable again (LRU)
  assert.equal(back.slot.id, 'agy:1');
  p.release(back, 'quota');                                            // 2nd consecutive failure -> 10 min
  const s = p.status().find((x) => x.slot.id === 'agy:1')!.state;
  assert.equal(s.cooldownUntil - t, 10 * 60_000);
});

test('pool: all slots cooling -> PoolExhausted with retry time; short waits are honoured', async () => {
  t = 1_000_000;
  const p = new SlotPool({ agy: mk(1) }, undefined, clock);
  p.release(await p.acquire('agy'), 'quota');
  await assert.rejects(p.acquire('agy', 1000), (e: any) => e instanceof PoolExhausted && e.retryAt === t + 5 * 60_000);
  p.reset('agy:1');
  assert.equal((await p.acquire('agy')).slot.id, 'agy:1');
});

test('pool: login-needed slot is taken out until reset; all-login rejects immediately', async () => {
  t = 1_000_000;
  const p = new SlotPool({ agy: mk(2) }, undefined, clock);
  const a = await p.acquire('agy'); p.release(a, 'login');
  const b = await p.acquire('agy'); assert.equal(b.slot.id, 'agy:2'); p.release(b, 'login');
  await assert.rejects(p.acquire('agy', 10_000), /needs login/);
  p.reset(); assert.ok(await p.acquire('agy'));
});

test('pool: cooldowns persist across pool instances via the store', async () => {
  t = 1_000_000;
  const store = new Store(':memory:');
  const p1 = new SlotPool({ agy: mk(2) }, store, clock);
  p1.release(await p1.acquire('agy'), 'quota');
  const p2 = new SlotPool({ agy: mk(2) }, store, clock);
  assert.equal((await p2.acquire('agy')).slot.id, 'agy:2');
});

test('pool: unknown agent rejects', async () => {
  await assert.rejects(new SlotPool({}).acquire('codex'), PoolExhausted);
});
