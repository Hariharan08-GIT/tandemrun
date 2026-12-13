import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentId } from './types.ts';

export type UiMode = 'cli' | 'web';
export type Autonomy = 'unattended' | 'approve';

export interface AgentSettings {
  /** Model name or alias passed to the agent's CLI. Empty = the CLI's own default. */
  model: string;
  /** Reasoning effort. Empty = the CLI's own default. Valid values differ per agent (see EFFORTS). */
  effort: string;
}
export interface Instructions {
  /** House rules added to every step's prompt, for every agent. */
  global: string;
  /** Extra guidance only for the head agent's planning and decisions. */
  head: string;
  /** Extra rules per agent. */
  byAgent: Record<AgentId, string>;
}

/** Effort scales the three CLIs accept. */
export const EFFORTS: Record<AgentId, string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  agy: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high'],
};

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
  /** Per-agent model + effort. */
  agents: Record<AgentId, AgentSettings>;
  instructions: Instructions;
  /** Tell the head the measured calibration scores and use them for the fallback plan. */
  useCalibration: boolean;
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
  agents: { claude: { model: '', effort: '' }, agy: { model: '', effort: '' }, codex: { model: '', effort: '' } },
  instructions: { global: '', head: '', byAgent: { claude: '', agy: '', codex: '' } },
  useCalibration: true,
};

/** Deep-merge saved settings over the defaults so older config files keep working. */
function withDefaults(raw: any): FoundryConfig {
  const d = DEFAULTS;
  return {
    ...d, ...raw,
    roles: { ...d.roles, ...(raw?.roles ?? {}) },
    strengths: { ...d.strengths, ...(raw?.strengths ?? {}) },
    agents: Object.fromEntries((['claude', 'agy', 'codex'] as AgentId[]).map((a) => [a, { ...d.agents[a], ...(raw?.agents?.[a] ?? {}) }])) as FoundryConfig['agents'],
    instructions: { ...d.instructions, ...(raw?.instructions ?? {}), byAgent: { ...d.instructions.byAgent, ...(raw?.instructions?.byAgent ?? {}) } },
  };
}

export function configDir(): string {
  return process.env.FOUNDRY_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'foundry');
}
export function dataDir(): string {
  return process.env.FOUNDRY_DATA ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'foundry');
}
const configPath = () => join(configDir(), 'config.json');

export function loadConfig(): FoundryConfig {
  try {
    return withDefaults(JSON.parse(readFileSync(configPath(), 'utf8')));
  } catch { return withDefaults({}); }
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
/** Model names go onto a command line: letters, digits and . _ - : / only, never a leading dash. */
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,80}$/;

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
        case 'useCalibration': if (typeof r.useCalibration !== 'boolean') throw new Error('useCalibration must be true or false'); out.useCalibration = r.useCalibration; break;
        case 'agents': {
          const a = r.agents as Record<string, any>;
          const next = structuredClone(current.agents);
          for (const id of Object.keys(a ?? {})) {
            if (!AGENT_IDS.includes(id as AgentId)) throw new Error(`unknown agent "${id}"`);
            const v = a[id] ?? {};
            if ('model' in v) {
              if (typeof v.model !== 'string' || (v.model !== '' && !MODEL_RE.test(v.model))) throw new Error(`invalid model name for ${id}`);
              next[id as AgentId].model = v.model;
            }
            if ('effort' in v) {
              if (typeof v.effort !== 'string' || (v.effort !== '' && !EFFORTS[id as AgentId].includes(v.effort))) throw new Error(`effort for ${id} must be one of: ${EFFORTS[id as AgentId].join(', ')} (or empty for default)`);
              next[id as AgentId].effort = v.effort;
            }
          }
          out.agents = next; break;
        }
        case 'strengths': {
          const st = r.strengths as Record<string, unknown>;
          const next = { ...current.strengths };
          for (const id of Object.keys(st ?? {})) {
            if (!AGENT_IDS.includes(id as AgentId)) throw new Error(`unknown agent "${id}"`);
            if (typeof st[id] !== 'string' || (st[id] as string).length > 600) throw new Error(`strengths for ${id} must be text up to 600 characters`);
            next[id as AgentId] = (st[id] as string).trim();
          }
          out.strengths = next; break;
        }
        case 'instructions': {
          const ins = r.instructions as any;
          const next = structuredClone(current.instructions);
          const text = (v: unknown, max: number, what: string) => { if (typeof v !== 'string' || v.length > max) throw new Error(`${what} must be text up to ${max} characters`); return v.trim(); };
          if (ins && 'global' in ins) next.global = text(ins.global, 4000, 'house rules');
          if (ins && 'head' in ins) next.head = text(ins.head, 2000, 'head guidance');
          for (const id of Object.keys(ins?.byAgent ?? {})) {
            if (!AGENT_IDS.includes(id as AgentId)) throw new Error(`unknown agent "${id}"`);
            next.byAgent[id as AgentId] = text(ins.byAgent[id], 2000, `${id} rules`);
          }
          out.instructions = next; break;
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
