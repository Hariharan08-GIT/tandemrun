// Putting a finished run's branch into the user's project. One implementation shared by the browser,
// the terminal and the automatic merge after a run, so they all behave (and refuse) the same way.
import { execFileSync } from 'node:child_process';
import { removeWorktree } from './worktree.ts';
import { repoStatus } from './project.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export type MergeErrorCode = 'dirty' | 'detached' | 'conflict';
export class MergeError extends Error {
  code: MergeErrorCode;
  constructor(code: MergeErrorCode, message: string) { super(message); this.name = 'MergeError'; this.code = code; }
}

export interface MergeTarget { id: string; task: string; repo: string; branch: string; worktree: string; base?: string | null }

/** True when the project had no files at all when the run started (a brand-new folder). */
export function isEmptyBase(repo: string, base: string): boolean {
  try { return git(repo, 'ls-tree', '-r', '--name-only', base).length === 0; } catch { return false; }
}

/**
 * Merge the run's branch into the branch the project is on, then remove the run's worktree and branch.
 * Refuses (and changes nothing) if the project has uncommitted changes, is detached, or the merge conflicts.
 */
export function mergeRun(run: MergeTarget): { into: string; commit: string } {
  const st = repoStatus(run.repo);
  if (st.dirty) throw new MergeError('dirty', 'Your project has uncommitted changes. Commit or stash them, then merge.');
  if (!st.branch || st.branch === 'HEAD') throw new MergeError('detached', 'Your project is not on a branch.');
  // A brand-new project gets the run's commits as they are (fast-forward); otherwise one merge commit per run.
  const flat = run.base ? isEmptyBase(run.repo, run.base) : false;
  const args = ['-c', 'user.name=Tandemrun', '-c', 'user.email=tandemrun@localhost', 'merge', ...(flat ? [] : ['--no-ff']), '-m', `Merge Tandemrun run ${run.id}: ${run.task.slice(0, 60)}`, run.branch];
  try { git(run.repo, ...args); }
  catch {
    try { git(run.repo, 'merge', '--abort'); } catch { /* nothing to abort */ }
    throw new MergeError('conflict', 'The changes conflict with your current code, so nothing was merged. The branch is kept: ' + run.branch);
  }
  try { removeWorktree({ path: run.worktree, branch: run.branch, repo: run.repo, base: run.base ?? '' }, false); git(run.repo, 'branch', '-d', run.branch); } catch { /* cleanup is best effort */ }
  return { into: st.branch, commit: git(run.repo, 'rev-parse', 'HEAD') };
}
