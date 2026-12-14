import type { AgentId } from './types.ts';
import { EFFORTS, type TandemrunConfig } from './config.ts';

export interface Preset {
  label: string;
  description: string;
  effort: string | Partial<Record<AgentId, string>>;
  limits: Pick<TandemrunConfig, 'maxParallel' | 'maxRounds' | 'stageTimeoutMin' | 'stallMin'>;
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

/** The effort a preset wants for an agent, or '' when that agent has no such setting. */
const effortFor = (p: Preset, a: AgentId, efforts: Record<string, string[]>) => {
  const want = typeof p.effort === 'string' ? p.effort : p.effort[a] ?? '';
  return want === '' || (efforts[a] ?? []).includes(want) ? want : '';
};

/** Config patch for a preset. Keeps the user's model choices; only effort and limits change. */
export function presetPatch(name: string, cfg: TandemrunConfig, efforts: Record<string, string[]> = EFFORTS): Partial<TandemrunConfig> {
  const p = PRESETS[name];
  if (!p) throw new Error(`unknown preset "${name}"`);
  const agents = structuredClone(cfg.agents);
  for (const a of Object.keys(agents)) agents[a]!.effort = effortFor(p, a, efforts);
  return { ...p.limits, agents };
}

/** Which preset the current settings equal, or null when customised. */
export function matchingPreset(cfg: TandemrunConfig, efforts: Record<string, string[]> = EFFORTS): string | null {
  for (const [name, p] of Object.entries(PRESETS)) {
    const l = p.limits;
    if (cfg.maxParallel === l.maxParallel && cfg.maxRounds === l.maxRounds && cfg.stageTimeoutMin === l.stageTimeoutMin && cfg.stallMin === l.stallMin &&
      Object.keys(cfg.agents).every((a) => cfg.agents[a]!.effort === effortFor(p, a, efforts))) return name;
  }
  return null;
}
