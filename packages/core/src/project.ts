import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const has = (dir: string, f: string) => existsSync(join(dir, f));
const read = (dir: string, f: string) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return ''; } };

export interface RepoStatus { exists: boolean; isRepo: boolean; hasCommit: boolean; dirty: boolean; branch: string | null; root: string | null }

export function repoStatus(dir: string): RepoStatus {
  if (!existsSync(dir)) return { exists: false, isRepo: false, hasCommit: false, dirty: false, branch: null, root: null };
  try {
    const root = git(dir, 'rev-parse', '--show-toplevel');
    let hasCommit = true; let branch: string | null = null;
    try { git(root, 'rev-parse', '--verify', 'HEAD'); branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD'); } catch { hasCommit = false; }
    // Tracked changes only: stray untracked files cannot be clobbered by a merge (git itself refuses on a collision).
    const dirty = git(root, 'status', '--porcelain', '--untracked-files=no').length > 0;
    return { exists: true, isRepo: true, hasCommit, dirty, branch, root };
  } catch { return { exists: true, isRepo: false, hasCommit: false, dirty: false, branch: null, root: null }; }
}

/** Make a plain folder usable: git init + one initial commit of what is already there. */
export function initRepo(dir: string): void {
  const st = repoStatus(dir);
  if (!st.isRepo) git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=Tandemrun', '-c', 'user.email=tandemrun@localhost', 'commit', '-q', '--allow-empty', '-m', 'Initial commit (created by Tandemrun)');
}

/** Best-effort guess of the project's test command so the user never has to type one. */
export function detectTestCmd(dir: string): string | null {
  const pkg = read(dir, 'package.json');
  if (pkg) {
    try {
      const t = JSON.parse(pkg).scripts?.test;
      if (typeof t === 'string' && !/no test specified/i.test(t)) {
        if (has(dir, 'pnpm-lock.yaml')) return 'pnpm test';
        if (has(dir, 'yarn.lock')) return 'yarn test';
        if (has(dir, 'bun.lock') || has(dir, 'bun.lockb')) return 'bun test';
        return 'npm test';
      }
    } catch { /* malformed package.json: fall through */ }
  }
  if (has(dir, 'go.mod')) return 'go test ./...';
  if (has(dir, 'Cargo.toml')) return 'cargo test';
  const py = has(dir, 'pytest.ini') || /\[tool\.pytest|pytest/.test(read(dir, 'pyproject.toml')) || has(dir, 'tox.ini') ||
    (has(dir, 'tests') && (() => { try { return readdirSync(join(dir, 'tests')).some((f) => /^test_.*\.py$/.test(f)); } catch { return false; } })());
  if (py) return 'python -m pytest -q';
  if (/^test:/m.test(read(dir, 'Makefile'))) return 'make test';
  return null;
}

/** Dependency install for a fresh worktree (node_modules etc. are gitignored, so they are not there). */
export function detectSetupCmd(dir: string): string | null {
  if (!has(dir, 'package.json') || has(dir, 'node_modules')) return null;
  if (has(dir, 'pnpm-lock.yaml')) return 'pnpm install --frozen-lockfile';
  if (has(dir, 'yarn.lock')) return 'yarn install --frozen-lockfile';
  if (has(dir, 'package-lock.json')) return 'npm ci --no-audit --no-fund';
  return null;
}
