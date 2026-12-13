'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type AgentInfo } from '../lib/api';
import type { Labels } from '../lib/derive';

interface Meta { agents: AgentInfo[]; labels: Labels }
const Ctx = createContext<Meta>({ agents: [], labels: {} });

/** Shares the agent list (names, custom flags) with every screen so nothing assumes exactly three agents. */
export function AgentMetaProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta>({ agents: [], labels: {} });
  useEffect(() => {
    let alive = true;
    const load = () => api.state().then((s) => alive && setMeta({ agents: s.agents, labels: Object.fromEntries(s.agents.map((a) => [a.agent, a.label])) }), () => {});
    load(); const i = setInterval(load, 10_000);
    return () => { alive = false; clearInterval(i); };
  }, []);
  return <Ctx.Provider value={meta}>{children}</Ctx.Provider>;
}
export const useAgentMeta = () => useContext(Ctx);
