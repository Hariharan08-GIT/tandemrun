import type { Adapter, AgentId, Slot } from '../types.ts';
import { agy } from './agy.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';

export const adapters: Record<AgentId, Adapter> = { claude, agy, codex };

export interface Detected { agent: AgentId; slots: Slot[] }

export async function detectAll(): Promise<Detected[]> {
  return Promise.all((Object.values(adapters)).map(async (a) => ({ agent: a.id, slots: await a.detect() })));
}

export { agy, claude, codex };
