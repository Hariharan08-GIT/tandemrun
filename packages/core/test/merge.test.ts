import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MergeError, createWorktree, commitAll, isEmptyBase, mergeRun } from '../src/index.ts';
import { makeEmptyRepo, makeRepo } from './helpers.ts';

/** A finished run: a worktree on its own branch with one committed file. */
function finishedRun(repo: string, file = 'out.txt', body = 'done') {
  const wt = createWorktree(repo, 'r1');
  writeFileSync(join(wt.path, file), body);
  commitAll(wt, 'step s1');
  return { id: 'r1', task: 'make a thing', repo, branch: wt.branch, worktree: wt.path, base: wt.base };
}

test('mergeRun: the files land in the project root, and the worktree and branch are cleaned up', () => {
  const { repo, g } = makeRepo();
  const run = finishedRun(repo);
  assert.equal(existsSync(join(repo, 'out.txt')), false, 'nothing in the project before merging');
  const { into } = mergeRun(run);
  assert.equal(into, 'main');
  assert.equal(readFileSync(join(repo, 'out.txt'), 'utf8'), 'done');
  assert.equal(existsSync(run.worktree), false, 'worktree removed');
  assert.equal(g('branch', '--list', run.branch).trim(), '', 'branch removed');
  assert.equal(g('log', '--merges', '--format=%s').trim().split('\n').length, 1, 'existing project: one merge commit per run');
});

test('mergeRun: a brand-new project gets the run’s commits as they are (no merge commit)', () => {
  const { repo, g } = makeEmptyRepo();
  const run = finishedRun(repo);
  assert.equal(isEmptyBase(repo, run.base), true);
  mergeRun(run);
  assert.equal(readFileSync(join(repo, 'out.txt'), 'utf8'), 'done');
  assert.equal(g('log', '--merges', '--format=%s').trim(), '', 'linear history');
  assert.equal(isEmptyBase(makeRepo().repo, 'HEAD'), false);
});

test('mergeRun: refuses (and changes nothing) when the project has uncommitted changes', () => {
  const { repo } = makeRepo();
  const run = finishedRun(repo);
  writeFileSync(join(repo, 'README.md'), 'edited by me');
  assert.throws(() => mergeRun(run), (e: unknown) => e instanceof MergeError && e.code === 'dirty');
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), 'edited by me');
  assert.equal(existsSync(run.worktree), true, 'the run is kept so it can be merged later');
});

test('mergeRun: a conflict is aborted cleanly and the branch is kept', () => {
  const { repo, g } = makeRepo();
  const run = finishedRun(repo, 'README.md', 'the run’s version');
  writeFileSync(join(repo, 'README.md'), 'someone else’s version'); g('commit', '-qam', 'other change');
  assert.throws(() => mergeRun(run), (e: unknown) => e instanceof MergeError && e.code === 'conflict');
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), 'someone else’s version');
  assert.equal(g('status', '--porcelain').trim(), '', 'no half-finished merge left behind');
  assert.ok(g('branch', '--list', run.branch).includes('tandemrun/'));
});

test('mergeRun: refuses on a detached HEAD', () => {
  const { repo, g } = makeRepo();
  const run = finishedRun(repo);
  g('checkout', '-q', '--detach');
  assert.throws(() => mergeRun(run), (e: unknown) => e instanceof MergeError && e.code === 'detached');
});
