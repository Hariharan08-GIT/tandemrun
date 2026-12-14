import { join } from 'node:path';
import { agy } from './adapters/agy.ts';
import { claude } from './adapters/claude.ts';
import { codex } from './adapters/codex.ts';
import { configDir, type TandemrunConfig } from './config.ts';
import { genericAdapter, loadSpecs } from './agentspec.ts';
import type { Adapter, AgentId, Slot } from './types.ts';

export const BUILTIN: Record<string, Adapter> = { claude, agy, codex };
export const pluginDir = () => join(configDir(), 'agents');

export interface Registry {
  adapters: Record<AgentId, Adapter>;
  /** Plugin files that could not be loaded, with the reason (shown in the UI and `tandemrun doctor`). */
  errors: { file: string; error: string }[];
  ids(): AgentId[];
  efforts(): Record<AgentId, string[]>;
}

/** Built-in agents plus any valid JSON agents in ~/.config/tandemrun/agents. */
export function loadRegistry(dir = pluginDir()): Registry {
  const { specs, errors } = loadSpecs(dir);
  const adapters: Record<AgentId, Adapter> = { ...BUILTIN };
  for (const s of specs) adapters[s.id] = genericAdapter(s);
  return { adapters, errors, ids: () => Object.keys(adapters), efforts: () => Object.fromEntries(Object.values(adapters).map((a) => [a.id, a.meta.efforts])) };
}

/** Make sure every known agent has a settings/strengths/rules entry (custom agents are not in the defaults). */
export function withAgents(cfg: TandemrunConfig, adapters: Record<AgentId, Adapter>): TandemrunConfig {
  const next = structuredClone(cfg);
  for (const [id, a] of Object.entries(adapters)) {
    next.agents[id] ??= { model: '', effort: '' };
    next.strengths[id] ??= a.meta.strengths;
    next.instructions.byAgent[id] ??= '';
  }
  return next;
}

export interface Detected { agent: AgentId; slots: Slot[] }
export async function detectAll(adapters: Record<AgentId, Adapter> = loadRegistry().adapters): Promise<Detected[]> {
  return Promise.all(Object.values(adapters).map(async (a) => ({ agent: a.id, slots: await a.detect() })));
}
