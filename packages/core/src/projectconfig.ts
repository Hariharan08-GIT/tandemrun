import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILTIN_KNOWN, type TandemrunConfig, type KnownAgents } from './config.ts';
import { detectSetupCmd, detectTestCmd } from './project.ts';

/** What a repository may set for itself in .tandemrun.json (committed, shared with the team). */
export interface ProjectConfig {
  /** Command the kernel runs to verify the work. "" = never run tests for this project. */
  test?: string;
  /** Command run once in a fresh worktree before planning (e.g. install dependencies). "" = none. */
  setup?: string;
  /** House rules for every agent in this project (added after the user's own). */
  rules?: string;
  agentRules?: Record<string, string>;
  head?: string;
  roles?: Partial<Record<'research' | 'build' | 'review', string>>;
  maxRounds?: number; maxParallel?: number; stageTimeoutMin?: number; stallMin?: number;
}

export const PROJECT_FILE = '.tandemrun.json';
const ALLOWED = ['test', 'setup', 'rules', 'agentRules', 'head', 'roles', 'maxRounds', 'maxParallel', 'stageTimeoutMin', 'stallMin'];

export interface LoadedProject { path: string | null; config: ProjectConfig; warnings: string[] }

/**
 * Read and validate <repo>/.tandemrun.json. Never throws: problems become warnings and the offending keys are ignored.
 * Deliberately not allowed here: interface, autonomy, models/effort, ports — a repository must not change how Tandemrun
 * itself behaves on your machine, only describe the project.
 */
export function loadProjectConfig(repoRoot: string, known: KnownAgents = BUILTIN_KNOWN): LoadedProject {
  const path = join(repoRoot, PROJECT_FILE);
  let raw: any;
  try { raw = JSON.parse(readFileSync(path, 'utf8')); }
  catch (e: any) { return e?.code === 'ENOENT' ? { path: null, config: {}, warnings: [] } : { path, config: {}, warnings: [`${PROJECT_FILE} is not valid JSON, so it was ignored: ${String(e.message).slice(0, 100)}`] }; }
  const warnings: string[] = []; const cfg: ProjectConfig = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { path, config: {}, warnings: [`${PROJECT_FILE} must be a JSON object`] };
  const cmd = (k: 'test' | 'setup') => {
    const v = raw[k];
    if (typeof v !== 'string' || v.length > 500 || /[\r\n]/.test(v)) { warnings.push(`"${k}" must be a one-line command (up to 500 characters)`); return; }
    cfg[k] = v.trim();
  };
  const text = (k: 'rules', max: number) => { if (typeof raw[k] !== 'string' || raw[k].length > max) warnings.push(`"${k}" must be text up to ${max} characters`); else cfg[k] = raw[k].trim(); };
  const num = (k: 'maxRounds' | 'maxParallel' | 'stageTimeoutMin' | 'stallMin', lo: number, hi: number) => {
    if (typeof raw[k] !== 'number' || !Number.isFinite(raw[k]) || raw[k] < lo || raw[k] > hi) warnings.push(`"${k}" must be a number from ${lo} to ${hi}`); else cfg[k] = Math.floor(raw[k]);
  };
  for (const k of Object.keys(raw)) {
    if (!ALLOWED.includes(k)) { warnings.push(`"${k}" is not allowed in ${PROJECT_FILE} and was ignored`); continue; }
    switch (k) {
      case 'test': case 'setup': cmd(k); break;
      case 'rules': text('rules', 4000); break;
      case 'agentRules': {
        const out: Record<string, string> = {};
        for (const [a, t] of Object.entries(raw.agentRules ?? {})) {
          if (!known.ids.includes(a)) warnings.push(`agentRules: unknown agent "${a}"`);
          else if (typeof t !== 'string' || t.length > 2000) warnings.push(`agentRules.${a} must be text up to 2000 characters`);
          else out[a] = t.trim();
        }
        cfg.agentRules = out; break;
      }
      case 'head': if (known.ids.includes(raw.head)) cfg.head = raw.head; else warnings.push(`"head": unknown agent "${raw.head}"`); break;
      case 'roles': {
        const out: ProjectConfig['roles'] = {};
        for (const role of ['research', 'build', 'review'] as const) if (raw.roles?.[role] !== undefined) {
          if (known.ids.includes(raw.roles[role])) out[role] = raw.roles[role]; else warnings.push(`roles.${role}: unknown agent "${raw.roles[role]}"`);
        }
        cfg.roles = out; break;
      }
      case 'maxRounds': num('maxRounds', 0, 5); break;
      case 'maxParallel': num('maxParallel', 1, 8); break;
      case 'stageTimeoutMin': num('stageTimeoutMin', 1, 240); break;
      case 'stallMin': num('stallMin', 1, 120); break;
    }
  }
  return { path, config: cfg, warnings };
}

export interface RunSettings {
  cfg: TandemrunConfig;
  testCmd: string | undefined;
  setupCmd: string | undefined;
  project: LoadedProject;
  /** Where each command came from, so the UI/CLI can say so. */
  testSource: 'you' | 'project' | 'detected' | 'none';
}

/**
 * Combine the user's settings with the repository's. Precedence for the test command:
 * what the user typed for this run > the project's .tandemrun.json > auto-detection.
 */
export function resolveRunSettings(cfg: TandemrunConfig, repoRoot: string, opts: { testCmd?: string | null; known?: KnownAgents } = {}): RunSettings {
  const project = loadProjectConfig(repoRoot, opts.known);
  const p = project.config;
  const next = structuredClone(cfg);
  if (p.rules) next.instructions.global = [next.instructions.global, `Project rules:\n${p.rules}`].filter(Boolean).join('\n\n');
  for (const [a, t] of Object.entries(p.agentRules ?? {})) next.instructions.byAgent[a] = [next.instructions.byAgent[a], t].filter(Boolean).join('\n');
  if (p.head) next.head = p.head;
  if (p.roles) Object.assign(next.roles, p.roles);
  for (const k of ['maxRounds', 'maxParallel', 'stageTimeoutMin', 'stallMin'] as const) if (p[k] !== undefined) next[k] = p[k]!;

  let testCmd: string | undefined; let testSource: RunSettings['testSource'] = 'none';
  if (typeof opts.testCmd === 'string') { testCmd = opts.testCmd.trim() || undefined; testSource = testCmd ? 'you' : 'none'; }
  else if (p.test !== undefined) { testCmd = p.test || undefined; testSource = testCmd ? 'project' : 'none'; }
  else { testCmd = detectTestCmd(repoRoot) ?? undefined; testSource = testCmd ? 'detected' : 'none'; }
  const setupCmd = p.setup !== undefined ? p.setup || undefined : detectSetupCmd(repoRoot) ?? undefined;
  return { cfg: next, testCmd, setupCmd, project, testSource };
}
