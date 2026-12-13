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
  /** Hard per-stage wall-clock limit, minutes. */
  stageTimeoutMin: number;
}

export const DEFAULTS: FoundryConfig = {
  ui: 'cli',
  head: 'claude',
  roles: { research: 'codex', build: 'agy', review: 'claude' },
  autonomy: 'unattended',
  stageTimeoutMin: 15,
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
    return { ...DEFAULTS, ...raw, roles: { ...DEFAULTS.roles, ...(raw.roles ?? {}) } };
  } catch { return { ...DEFAULTS, roles: { ...DEFAULTS.roles } }; }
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
