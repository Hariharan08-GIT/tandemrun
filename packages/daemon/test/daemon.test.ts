import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '@foundry/core';
import { startDaemon } from '../src/server.ts';
import { PLAN, fake, makeRepo, slot, step, type Behavior, type Ctx } from '../../core/test/helpers.ts';

process.env.FOUNDRY_HOME = mkdtempSync(join(tmpdir(), 'fhome-'));
const UI = 'http://localhost:4318';
const isPlan = (c: Ctx) => /Plan the work/.test(c.prompt);

let d: Awaited<ReturnType<typeof startDaemon>>;
let agy: (c: Ctx) => Behavior = () => ({ writes: ['feature.txt', 'hello'] });
let plan = PLAN([step('s1', 'agy', 'write'), step('s2', 'claude', 'read', ['s1'])]);

before(async () => {
  d = await startDaemon({
    port: 0, uiOrigins: [UI], store: new Store(':memory:'),
    engine: {
      heartbeatMs: 60_000,
      slots: { claude: [slot('claude:1')], agy: [slot('agy:1')], codex: [slot('codex:1')] },
      adapters: {
        claude: fake('claude', (c) => (isPlan(c) ? { reply: plan } : { reply: 'APPROVE good' })),
        agy: fake('agy', (c) => agy(c)),
        codex: fake('codex', () => ({ reply: 'research' })),
      },
    },
  });
});
after(() => d.close());

const base = () => `http://127.0.0.1:${d.port}`;
const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base() + path, { method, headers: { 'content-type': 'application/json', origin: UI, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => r.json() as Promise<any>;
const waitFor = async <T>(fn: () => Promise<T | false>, ms = 15000): Promise<T> => {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout waiting'); await new Promise((r) => setTimeout(r, 100)); }
};
const waitRun = (id: string, pred: (v: any) => boolean) => waitFor(async () => { const v = await json(await call('GET', `/api/runs/${id}`)); return pred(v) ? v : false; });

test('security: wrong Host, wrong Origin, and non-JSON posts are rejected; allowed origin gets CORS', async () => {
  // (fetch silently ignores a custom Host header, so use raw http to really send a rebinding-style one)
  const evilHost = await new Promise<number>((ok) => {
    request({ host: '127.0.0.1', port: d.port, path: '/api/health', headers: { host: 'evil.example:80' } }, (r) => { r.resume(); ok(r.statusCode ?? 0); }).end();
  });
  assert.equal(evilHost, 403);
  assert.equal((await call('GET', '/api/health', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(base() + '/api/runs', { method: 'POST', headers: { 'content-type': 'text/plain', origin: UI }, body: '{"task":"x"}' })).status, 415);
  const ok = await call('GET', '/api/health');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), UI);
  const pre = await fetch(base() + '/api/runs', { method: 'OPTIONS', headers: { origin: UI } });
  assert.equal(pre.status, 204);
  assert.equal((await fetch(base() + '/api/health')).status, 200, 'non-browser clients (no Origin) still work');
});

test('runs: friendly errors for empty task, missing folder, not-a-repo, no commits', async () => {
  const code = async (b: object) => (await json(await call('POST', '/api/runs', b))).code;
  assert.equal(await code({ task: '  ' }), 'empty_task');
  assert.equal(await code({ task: 'x', repo: '/definitely/not/here' }), 'missing');
  const plain = mkdtempSync(join(tmpdir(), 'plain-'));
  assert.equal(await code({ task: 'x', repo: plain }), 'not_git');
  const st = await json(await call('GET', `/api/repo?path=${encodeURIComponent(plain)}`));
  assert.equal(st.isRepo, false);
  assert.equal((await call('POST', '/api/repo/init', { path: plain })).status, 200);
  assert.equal((await json(await call('GET', `/api/repo?path=${encodeURIComponent(plain)}`))).hasCommit, true);
});

test('config: valid patch applies, invalid is rejected', async () => {
  const ok = await call('PUT', '/api/config', { head: 'codex', roles: { build: 'claude' }, maxParallel: 2 });
  assert.equal(ok.status, 200);
  const c = await json(ok);
  assert.deepEqual([c.head, c.roles.build, c.maxParallel], ['codex', 'claude', 2]);
  assert.equal((await call('PUT', '/api/config', { head: 'gpt' })).status, 422);
  assert.equal((await call('PUT', '/api/config', { evil: 1 })).status, 422);
  assert.equal((await call('PUT', '/api/config', { maxParallel: 999 })).status, 422);
  await call('PUT', '/api/config', { head: 'claude', roles: { build: 'agy' }, maxParallel: 3 });
});

test('full flow: start run -> SSE stream -> diff -> merge into the user branch', async () => {
  const { repo, g } = makeRepo();
  const r = await call('POST', '/api/runs', { task: 'add a feature', repo, testCmd: 'test -f feature.txt' });
  assert.equal(r.status, 201);
  const { id } = await json(r);

  // SSE: replays from the start and ends by itself when the run is over
  const sse = await fetch(`${base()}/api/runs/${id}/events`, { headers: { origin: UI } });
  const text = await sse.text();
  assert.match(text, /event: end/);
  const kinds = [...text.matchAll(/^data: (.*)$/gm)].map((m) => { try { return JSON.parse(m[1]!).kind as string; } catch { return ''; } });
  for (const k of ['run_started', 'plan', 'step_started', 'step_finished', 'verify', 'run_finished']) assert.ok(kinds.includes(k), `stream has ${k}`);
  const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));

  const v = await waitRun(id, (x) => x.run.status === 'done');
  assert.equal(v.run.ok, 1);
  assert.equal(v.steps.length, 2);
  assert.equal(v.verify.ok, true);

  const diff = await json(await call('GET', `/api/runs/${id}/diff`));
  assert.deepEqual(diff.files, [{ status: 'A', path: 'feature.txt' }]);
  assert.match(diff.diff, /\+hello/);

  // dirty project -> refused, nothing changes
  writeFileSync(join(repo, 'README.md'), 'edited');
  const refused = await call('POST', `/api/runs/${id}/merge`, {});
  assert.equal(refused.status, 409);
  assert.equal((await json(refused)).code, 'dirty');
  g('checkout', '--', 'README.md');
  writeFileSync(join(repo, 'notes.txt'), 'my own untracked scratch file'); // must not block the merge

  const merged = await call('POST', `/api/runs/${id}/merge`, {});
  assert.equal(merged.status, 200);
  assert.equal(readFileSync(join(repo, 'feature.txt'), 'utf8'), 'hello');
  assert.equal(readFileSync(join(repo, 'notes.txt'), 'utf8'), 'my own untracked scratch file', 'untracked files untouched');
  assert.equal(g('branch', '--list', 'foundry/*').trim(), '', 'branch cleaned up');
  assert.equal((await json(await call('GET', `/api/runs/${id}`))).run.status, 'merged');
  assert.equal((await call('GET', `/api/runs/${id}/diff`)).status, 410);
});

test('discard removes the branch and worktree and leaves the project untouched', async () => {
  const { repo, g } = makeRepo();
  const { id } = await json(await call('POST', '/api/runs', { task: 't', repo }));
  const v = await waitRun(id, (x) => x.run.status === 'done');
  assert.equal((await call('POST', `/api/runs/${id}/discard`, {})).status, 200);
  assert.equal(g('branch', '--list', 'foundry/*').trim(), '');
  assert.equal(existsSync(v.run.worktree), false);
  assert.equal(existsSync(join(repo, 'feature.txt')), false);
});

test('approve mode: run waits for the browser; declining cancels cleanly', async () => {
  await call('PUT', '/api/config', { autonomy: 'approve' });
  try {
    const { repo } = makeRepo();
    const { id } = await json(await call('POST', '/api/runs', { task: 't', repo }));
    const v = await waitRun(id, (x) => x.awaitingApproval);
    assert.equal(v.plan.steps.length, 2);
    assert.equal(v.steps.length, 0, 'nothing ran yet');
    assert.equal((await call('POST', `/api/runs/${id}/approve`, { approve: false })).status, 200);
    const done = await waitRun(id, (x) => x.run.status === 'cancelled');
    assert.equal(done.run.ok, 0);
    assert.equal((await call('POST', `/api/runs/${id}/approve`, { approve: true })).status, 409);
  } finally { await call('PUT', '/api/config', { autonomy: 'unattended' }); }
});

test('stop button: cancel kills the running agent, keeps the branch, marks cancelled', async () => {
  const prev = agy; agy = () => ({ hang: true });
  try {
    const { repo, g } = makeRepo();
    const { id } = await json(await call('POST', '/api/runs', { task: 't', repo }));
    await waitRun(id, (x) => x.steps.some((s: any) => s.status === 'running'));
    assert.equal((await json(await call('GET', `/api/runs/${id}`))).controllable, true);
    assert.equal((await call('POST', `/api/runs/${id}/cancel`, {})).status, 200);
    const v = await waitRun(id, (x) => x.run.status === 'cancelled');
    assert.match(v.run.reason, /stopped by user/);
    assert.match(g('branch', '--list', 'foundry/*'), /foundry\//);
    assert.equal((await call('POST', `/api/runs/${id}/cancel`, {})).status, 409);
  } finally { agy = prev; }
});

test('state: agents with slots and pool health; pool reset endpoint', async () => {
  const s = await json(await call('GET', '/api/state'));
  assert.deepEqual(s.agents.map((a: any) => a.agent).sort(), ['agy', 'claude', 'codex']);
  assert.equal(s.agents.find((a: any) => a.agent === 'agy').slots[0].id, 'agy:1');
  assert.equal((await call('POST', '/api/pool/reset', {})).status, 200);
});

test('merge: an untracked file that collides with the incoming change is refused safely', async () => {
  const { repo } = makeRepo();
  const { id } = await json(await call('POST', '/api/runs', { task: 't', repo }));
  await waitRun(id, (x) => x.run.status === 'done');
  writeFileSync(join(repo, 'feature.txt'), 'precious user content');
  const r = await call('POST', `/api/runs/${id}/merge`, {});
  assert.equal(r.status, 409);
  assert.equal(readFileSync(join(repo, 'feature.txt'), 'utf8'), 'precious user content', 'user file survives');
  assert.equal((await json(await call('GET', `/api/runs/${id}`))).run.status, 'done', 'run is still mergeable later');
});
