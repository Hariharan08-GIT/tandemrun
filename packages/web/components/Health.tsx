'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type DoctorView, type PingResult } from '../lib/api';
import { AgentTag } from './bits';

const ICON = { ok: <span className="plus">✓</span>, fail: <span className="minus">✕</span>, warn: <span style={{ color: 'var(--warn)' }}>!</span>, info: <span className="faint">·</span> } as const;

/** Setup checks with a concrete fix for each problem, plus a live "does each agent actually answer?" test. */
export default function Health({ compact, onReady }: { compact?: boolean; onReady?: (ready: boolean) => void }) {
  const [doc, setDoc] = useState<DoctorView | null>(null);
  const [err, setErr] = useState('');
  const [ping, setPing] = useState<PingResult[] | null>(null);
  const [pinging, setPinging] = useState(false);
  const load = useCallback(() => api.doctor().then((d) => { setDoc(d); onReady?.(d.ready); }, (e) => setErr(e instanceof ApiError ? e.message : String(e))), [onReady]);
  useEffect(() => { load(); }, [load]);

  async function test() {
    setPinging(true); setPing(null);
    try { setPing((await api.ping(undefined, true)).results); } catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); }
    setPinging(false); load();
  }
  if (err) return <div className="err">{err}</div>;
  if (!doc) return <div className="faint">Checking your setup…</div>;
  const problems = doc.checks.filter((c) => c.status === 'fail' || c.status === 'warn');
  const rest = doc.checks.filter((c) => c.status === 'ok' || c.status === 'info');

  return (
    <div className="stack" style={{ gap: 14 }}>
      {problems.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          {problems.map((c) => (
            <div key={c.id} className={`banner ${c.status === 'fail' ? 'bad' : 'warn'}`} style={{ alignItems: 'flex-start' }}>
              <div style={{ display: 'grid', gap: 3 }}><b>{ICON[c.status]} {c.title}</b><span className="muted" style={{ fontSize: 14 }}>{c.detail}</span>
                {c.fix && <span style={{ fontSize: 14 }}>→ {c.fix}</span>}</div>
            </div>
          ))}
        </div>
      )}
      {(!compact || problems.length === 0) && (
        <div className="card pad0"><div className="list">
          {rest.filter((c) => !compact || c.status === 'ok').map((c) => (
            <div className="item" key={c.id} style={{ gridTemplateColumns: '22px 1fr auto' }}>
              {ICON[c.status]}<span className="t">{c.title}</span><span className="faint" style={{ fontSize: 12, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.detail}</span>
            </div>
          ))}
        </div></div>
      )}
      <div className="row">
        <button className="btn" onClick={test} disabled={pinging || !doc.checks.some((c) => c.id.startsWith('agent:') && c.status === 'ok')}>{pinging ? 'Asking each agent…' : 'Test my agents'}</button>
        <span className="faint" style={{ fontSize: 13 }}>Sends one tiny message to every agent and account to confirm it is signed in and answering.</span>
        <button className="btn ghost" onClick={load}>Re-check</button>
      </div>
      {ping && (
        <div className="card" style={{ padding: 12 }}>
          {ping.map((r) => (
            <div key={r.slot} className="slotrow" style={{ gridTemplateColumns: '120px 1fr 70px 1fr' }}>
              <AgentTag agent={r.agent} /><span className="mono">{r.slot}</span><span className="faint">{(r.ms / 1000).toFixed(1)}s</span>
              <span className={r.ok ? 'plus' : 'minus'} style={{ fontSize: 13 }}>{r.ok ? '✓ answered' : '✕ ' + r.detail}</span>
            </div>
          ))}
          {ping.some((r) => !r.ok) && <p className="faint" style={{ fontSize: 12, margin: '10px 0 0' }}>An agent that fails here usually needs you to sign in once in a terminal (run it by hand), or it is out of quota.</p>}
        </div>
      )}
    </div>
  );
}
