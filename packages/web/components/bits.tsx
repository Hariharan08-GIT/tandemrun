'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { agentColor, agentLabel, type AgentId } from '../lib/derive';
import { useAgentMeta } from './AgentMeta';

export function AgentTag({ agent }: { agent: AgentId }) {
  const { labels, agents } = useAgentMeta();
  const custom = agents.find((a) => a.agent === agent)?.custom;
  return <span className="agent" style={{ ['--c' as string]: agentColor(agent) }}>{agentLabel(agent, labels)}{custom && <span className="tag" style={{ marginLeft: 4 }}>custom</span>}</span>;
}

export function StatusPill({ status, ok }: { status: string; ok?: number | null }) {
  const map: Record<string, [string, string]> = {
    running: ['run', 'Running'], done: [ok === 0 ? 'bad' : 'good', 'Ready for review'], failed: ['bad', 'Needs attention'], cancelled: ['warn', 'Stopped'],
    interrupted: ['warn', 'Interrupted'], merged: ['good', 'Merged'], discarded: ['', 'Discarded'],
  };
  const [cls, label] = map[status] ?? ['', status];
  return <span className={`pill ${cls}`}>{status === 'running' && <span className="spin" style={{ width: 9, height: 9, borderWidth: 1.5 }} aria-hidden="true" />}{label}</span>;
}

export function Spinner() { return <span className="spin" aria-hidden="true" />; }

export function Elapsed({ from, to }: { from: number; to?: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (to) return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [to]);
  const s = Math.max(0, Math.round(((to ?? now) - from) / 1000));
  return <span className="mono num">{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`}</span>;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' });
export function ago(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
}

export function Toast({ msg, bad }: { msg: string; bad?: boolean }) { return msg ? <div className={`toast ${bad ? 'bad' : ''}`} role="status" aria-live="polite">{msg}</div> : null; }

export function useToast(): [ReactNode, (m: string, bad?: boolean) => void] {
  const [t, setT] = useState<{ m: string; bad: boolean }>({ m: '', bad: false });
  useEffect(() => { if (!t.m) return; const id = setTimeout(() => setT({ m: '', bad: false }), 3200); return () => clearTimeout(id); }, [t]);
  return [<Toast key="t" msg={t.m} bad={t.bad} />, (m, bad = false) => setT({ m, bad })];
}
