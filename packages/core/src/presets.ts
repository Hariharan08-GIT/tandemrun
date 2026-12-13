import type { AgentId } from './types.ts';
import type { FoundryConfig } from './config.ts';

export interface Preset {
  label: string;
  description: string;
  effort: string | Partial<Record<AgentId, string>>;
  limits: Pick<FoundryConfig, 'maxParallel' | 'maxRounds' | 'stageTimeoutMin' | 'stallMin'>;
}

export const PRESETS: Record<string, Preset> = {
  fast: {
    label: 'Fast & light', description: 'Low reasoning effort, one fix round, shorter timeouts. Cheapest on quota.',
    effort: 'low', limits: { maxParallel: 3, maxRounds: 1, stageTimeoutMin: 8, stallMin: 3 },
  },
  balanced: {
    label: 'Balanced', description: 'Each agent’s own defaults. A good starting point.',
    effort: '', limits: { maxParallel: 3, maxRounds: 2, stageTimeoutMin: 15, stallMin: 5 },
  },
  thorough: {
    label: 'Thorough', description: 'High reasoning effort, up to three fix rounds, longer timeouts. Slower, uses more quota.',
    effort: 'high', limits: { maxParallel: 2, maxRounds: 3, stageTimeoutMin: 30, stallMin: 8 },
  },
};

const effortFor = (p: Preset, a: AgentId) => (typeof p.effort === 'string' ? p.effort : p.effort[a] ?? '');

/** Config patch for a preset. Keeps the user's model choices; only effort and limits change. */
export function presetPatch(name: string, cfg: FoundryConfig): Partial<FoundryConfig> {
  const p = PRESETS[name];
  if (!p) throw new Error(`unknown preset "${name}"`);
  const agents = structuredClone(cfg.agents);
  for (const a of Object.keys(agents) as AgentId[]) agents[a].effort = effortFor(p, a);
  return { ...p.limits, agents };
}

/** Which preset the current settings equal, or null when customised. */
export function matchingPreset(cfg: FoundryConfig): string | null {
  for (const [name, p] of Object.entries(PRESETS)) {
    const l = p.limits;
    if (cfg.maxParallel === l.maxParallel && cfg.maxRounds === l.maxRounds && cfg.stageTimeoutMin === l.stageTimeoutMin && cfg.stallMin === l.stallMin &&
      (Object.keys(cfg.agents) as AgentId[]).every((a) => cfg.agents[a].effort === effortFor(p, a))) return name;
  }
  return null;
}
