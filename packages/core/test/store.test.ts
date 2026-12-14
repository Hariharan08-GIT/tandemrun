import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';

test('store: runs, steps and events round-trip', () => {
  const s = new Store(':memory:');
  s.createRun({ id: 'r1', task: 't', repo: '/r', branch: 'b', worktree: '/w' });
  s.upsertStep({ runId: 'r1', id: 's1', round: 0, agent: 'codex', slot: null, mode: 'read', goal: 'g', status: 'pending' });
  s.upsertStep({ runId: 'r1', id: 's1', round: 0, agent: 'codex', slot: 'codex:1', mode: 'read', goal: 'g', status: 'done', summary: 'ok', startedAt: 1, endedAt: 2 });
  assert.equal(s.listSteps('r1').length, 1);
  assert.equal(s.listSteps('r1')[0]!.status, 'done');
  const a = s.addEvent('r1', 'plan', { n: 1 }); s.addEvent('r1', 'step_started', { id: 's1' });
  assert.deepEqual(s.listEvents('r1', a).map((e) => e.kind), ['step_started']);
  s.finishRun('r1', 'done', true);
  assert.equal(s.getRun('r1')!.ok, 1);
  assert.equal(s.getRun('r')!.id, 'r1'); // prefix lookup
});

test('store: runs left "running" are marked interrupted on next open; slot health persists', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'fdb-')), 'f.db');
  const a = new Store(path);
  a.createRun({ id: 'r1', task: 't', repo: '/r', branch: 'b', worktree: '/w' });
  a.putSlot({ slotId: 'agy:2', cooldownUntil: 99, fails: 2, reason: 'quota', lastUsed: 5, uses: 7 });
  a.db.prepare(`UPDATE runs SET pid=2147483000 WHERE id='r1'`).run(); // its owner process is gone
  a.close();
  const b = new Store(path);
  assert.equal(b.getRun('r1')!.status, 'interrupted');
  assert.equal(b.getSlot('agy:2')!.fails, 2);
  b.close();
});

test('store: a run owned by a live process is NOT marked interrupted by another process opening the db', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'fdb-')), 'f.db');
  const a = new Store(path);
  a.createRun({ id: 'live', task: 't', repo: '/r', branch: 'b', worktree: '/w', base: 'abc', testCmd: 'npm test' });
  const other = new Store(path); // e.g. `tandemrun runs` in a second terminal
  assert.equal(other.getRun('live')!.status, 'running');
  assert.equal(other.getRun('live')!.base, 'abc');
  // simulate the owner dying: pid that cannot exist
  a.db.prepare(`UPDATE runs SET pid=2147483000 WHERE id='live'`).run();
  other.reapInterrupted();
  assert.equal(other.getRun('live')!.status, 'interrupted');
  a.close(); other.close();
});

test('store: migrates a Phase 1 database that lacks the new run columns', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'fdb-')), 'old.db');
  const { DatabaseSync } = require_sqlite();
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE runs(id TEXT PRIMARY KEY, task TEXT, repo TEXT, branch TEXT, worktree TEXT, status TEXT, ok INTEGER, started_at INTEGER, finished_at INTEGER);
    INSERT INTO runs VALUES('o1','t','/r','b','/w','done',1,1,2);`);
  old.close();
  const s = new Store(path);
  assert.equal(s.getRun('o1')!.task, 't');
  assert.equal(s.getRun('o1')!.base, null);
  s.close();
});
import { createRequire } from 'node:module';
function require_sqlite() { return createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite'); }
