import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentId } from './types.ts';

export type UiMode = 'cli' | 'web';
export type Autonomy = 'unattended' | 'approve';

export interface FoundryConfig {
  /** Interface. Switchable any time: `foundry ui cli|web`. */
  ui: UiMode;
  /** Which agent is the head/conductor. */
  head: AgentId;
  /** Which agent handles each pipeline role. */
  roles: { research: AgentId; build: AgentId; review: AgentId };
  /** unattended = run without asking (always inside worktree + sandbox). approve = ask first. */
  autonomy: Autonomy;
  /** Hard per-step wall-clock limit, minutes. */
  stageTimeoutMin: number;
  /** Kill an agent that produces no output for this many minutes. */
  stallMin: number;
  /** Max read-only steps running at once (writers always run alone). */
  maxParallel: number;
  /** How many times the head may add steps after seeing results. */
  maxRounds: number;
  /** Hard cap on steps in a run, including head-added ones. */
  maxSteps: number;
  /** What the head is told each agent is good at. Phase 3 replaces these with measured scores. */
  strengths: Record<AgentId, string>;
}

export const DEFAULTS: FoundryConfig = {
  ui: 'cli',
  head: 'claude',
  roles: { research: 'codex', build: 'agy', review: 'claude' },
  autonomy: 'unattended',
  stageTimeoutMin: 15,
  stallMin: 5,
  maxParallel: 3,
  maxRounds: 2,
  maxSteps: 10,
  strengths: {
    codex: 'research, reading code, web search, analysis, comparing options. Weak at writing code.',
    agy: 'writing and fixing code, implementing features, writing tests. Weak at visual/frontend design.',
    claude: 'planning, review, frontend/UI design, tricky debugging; strong at everything.',
  },
};

export function configDir(): string {
  return process.env.FOUNDRY_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'foundry');
}
export function dataDir(): string {
  return process.env.FOUNDRY_DATA ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'foundry');
}
const configPath = () => join(configDir(), 'config.json');

export function loadConfig(): FoundryConfig {
  try {
    const raw = JSON.parse(readFileSync(configPath(), 'utf8'));
    return { ...DEFAULTS, ...raw, roles: { ...DEFAULTS.roles, ...(raw.roles ?? {}) }, strengths: { ...DEFAULTS.strengths, ...(raw.strengths ?? {}) } };
  } catch { return { ...DEFAULTS, roles: { ...DEFAULTS.roles }, strengths: { ...DEFAULTS.strengths } }; }
}

export function saveConfig(c: FoundryConfig): void {
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(c, null, 2) + '\n');
}

export function setConfig(patch: Partial<FoundryConfig>): FoundryConfig {
  const next = { ...loadConfig(), ...patch };
  saveConfig(next);
  return next;
}

const AGENT_IDS: AgentId[] = ['claude', 'agy', 'codex'];

/** Validate an untrusted config patch (from the browser). Only known keys, sane ranges. */
export function validateConfigPatch(raw: unknown, current: FoundryConfig): { ok: true; value: Partial<FoundryConfig> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'body must be an object' };
  const r = raw as Record<string, unknown>;
  const out: Partial<FoundryConfig> = {};
  const num = (k: string, min: number, max: number) => {
    const v = r[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error(`${k} must be a number between ${min} and ${max}`);
    return Math.floor(v);
  };
  try {
    for (const k of Object.keys(r)) {
      switch (k) {
        case 'ui': if (r.ui !== 'cli' && r.ui !== 'web') throw new Error('ui must be "cli" or "web"'); out.ui = r.ui; break;
        case 'head': if (!AGENT_IDS.includes(r.head as AgentId)) throw new Error('unknown head agent'); out.head = r.head as AgentId; break;
        case 'autonomy': if (r.autonomy !== 'unattended' && r.autonomy !== 'approve') throw new Error('autonomy must be "unattended" or "approve"'); out.autonomy = r.autonomy; break;
        case 'roles': {
          const ro = r.roles as Record<string, unknown>;
          const next = { ...current.roles };
          for (const role of ['research', 'build', 'review'] as const)
            if (ro && role in ro) { if (!AGENT_IDS.includes(ro[role] as AgentId)) throw new Error(`unknown agent for role ${role}`); next[role] = ro[role] as AgentId; }
          out.roles = next; break;
        }
        case 'stageTimeoutMin': out.stageTimeoutMin = num(k, 1, 240); break;
        case 'stallMin': out.stallMin = num(k, 1, 120); break;
        case 'maxParallel': out.maxParallel = num(k, 1, 8); break;
        case 'maxRounds': out.maxRounds = num(k, 0, 5); break;
        case 'maxSteps': out.maxSteps = num(k, 2, 30); break;
        default: throw new Error(`unknown setting "${k}"`);
      }
    }
  } catch (e) { return { ok: false, error: (e as Error).message }; }
  return { ok: true, value: out };
}
