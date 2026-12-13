import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectSetupCmd, detectTestCmd, initRepo, repoStatus } from '../src/index.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'fproj-'));
const put = (d: string, f: string, c = '') => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), c); };

test('detectTestCmd: node (npm/pnpm), ignores the npm placeholder, go, cargo, pytest, make', () => {
  let d = dir(); put(d, 'package.json', '{"scripts":{"test":"node --test"}}'); assert.equal(detectTestCmd(d), 'npm test');
  put(d, 'pnpm-lock.yaml'); assert.equal(detectTestCmd(d), 'pnpm test');
  d = dir(); put(d, 'package.json', '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}'); assert.equal(detectTestCmd(d), null);
  d = dir(); put(d, 'go.mod'); assert.equal(detectTestCmd(d), 'go test ./...');
  d = dir(); put(d, 'Cargo.toml'); assert.equal(detectTestCmd(d), 'cargo test');
  d = dir(); put(d, 'tests/test_x.py'); assert.equal(detectTestCmd(d), 'python -m pytest -q');
  d = dir(); put(d, 'Makefile', 'build:\n\tx\ntest:\n\ty\n'); assert.equal(detectTestCmd(d), 'make test');
  assert.equal(detectTestCmd(dir()), null);
});

test('detectSetupCmd: installs only when a lockfile exists and node_modules is absent', () => {
  let d = dir(); put(d, 'package.json', '{}'); put(d, 'package-lock.json'); assert.equal(detectSetupCmd(d), 'npm ci --no-audit --no-fund');
  put(d, 'node_modules/x'); assert.equal(detectSetupCmd(d), null);
  d = dir(); put(d, 'package.json', '{}'); assert.equal(detectSetupCmd(d), null);
});

test('repoStatus / initRepo: plain folder becomes a usable repo, existing files committed', () => {
  const d = dir(); put(d, 'a.txt', 'x');
  assert.deepEqual([repoStatus(d).isRepo, repoStatus(d).hasCommit], [false, false]);
  initRepo(d);
  const st = repoStatus(d);
  assert.deepEqual([st.isRepo, st.hasCommit, st.dirty, st.branch], [true, true, false, 'main']);
  assert.equal(repoStatus(join(d, 'nope')).exists, false);
});
