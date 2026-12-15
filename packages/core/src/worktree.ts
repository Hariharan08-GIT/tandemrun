import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export interface Worktree { path: string; branch: string; repo: string; base: string }

export function isRepoWithCommit(dir: string): boolean {
  try { git(dir, 'rev-parse', '--verify', 'HEAD'); return true; } catch { return false; }
}

/** Isolated checkout on its own branch. The user's working tree is never touched. */
export function createWorktree(repoDir: string, runId: string, fromBranch?: string): Worktree {
  if (!isRepoWithCommit(repoDir)) throw new Error(`${repoDir} is not a git repo with at least one commit`);
  const repo = git(repoDir, 'rev-parse', '--show-toplevel');
  // A follow-up run can start from an earlier run's unmerged branch, so it builds on that work.
  let base = git(repo, 'rev-parse', 'HEAD');
  if (fromBranch) { try { base = git(repo, 'rev-parse', '--verify', `refs/heads/${fromBranch}`); } catch { /* branch is gone: start from HEAD */ } }
  const root = join(repo, '.tandemrun', 'worktrees');
  mkdirSync(root, { recursive: true });
  const exclude = join(repo, '.git', 'info', 'exclude');
  try {
    if (existsSync(exclude) && !readFileSync(exclude, 'utf8').includes('.tandemrun/')) appendFileSync(exclude, '\n.tandemrun/\n');
  } catch { /* .git may be a file in nested worktrees; harmless */ }
  const path = join(root, runId);
  const branch = `tandemrun/${runId}`;
  git(repo, 'worktree', 'add', '-q', '-b', branch, path, base);
  return { path, branch, repo, base };
}

/** Everything the agents changed, including new files. */
export function diffAgainstBase(wt: Worktree): string {
  git(wt.path, 'add', '-A');
  return git(wt.path, 'diff', '--cached', '--no-color', wt.base);
}

export function changedFiles(wt: Worktree): string[] {
  git(wt.path, 'add', '-A');
  const out = git(wt.path, 'diff', '--cached', '--name-only', wt.base);
  return out ? out.split('\n') : [];
}

export function commitAll(wt: Worktree, message: string): boolean {
  git(wt.path, 'add', '-A');
  if (!git(wt.path, 'status', '--porcelain')) return false;
  git(wt.path, '-c', 'user.name=Tandemrun', '-c', 'user.email=tandemrun@localhost', 'commit', '-q', '-m', message);
  return true;
}

export function removeWorktree(wt: Worktree, deleteBranch = false): void {
  git(wt.repo, 'worktree', 'remove', '--force', wt.path);
  if (deleteBranch) git(wt.repo, 'branch', '-D', wt.branch);
}

export function listFiles(wt: Worktree, limit = 60): string {
  const out = git(wt.path, 'ls-files');
  const files = out ? out.split('\n') : [];
  return files.slice(0, limit).join('\n') + (files.length > limit ? `\n…(+${files.length - limit} more)` : '');
}
