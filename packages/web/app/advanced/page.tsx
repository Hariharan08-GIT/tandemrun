'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type AppState, type Config } from '../../lib/api';
import { AGENT_LABEL, type AgentId } from '../../lib/derive';
import { AgentTag, useToast } from '../../components/bits';

const AGENTS: AgentId[] = ['claude', 'codex', 'agy'];

export default function Advanced() {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState('');
  const [toast, say] = useToast();
  const load = useCallback(() => api.state().then(setState, (e) => setError(e instanceof ApiError ? e.message : String(e))), []);
  useEffect(() => { load(); const i = setInterval(load, 5000); return () => clearInterval(i); }, [load]);

  async function save(patch: Record<string, unknown>, msg = 'Saved') {
    try { const config = await api.setConfig(patch); setState((s) => (s ? { ...s, config } : s)); say(msg); }
    catch (e) { say(e instanceof ApiError ? e.message : String(e), true); }
  }

  if (error && !state) return <div className="banner bad" style={{ marginTop: 40 }}>{error}</div>;
  if (!state) return <div className="empty">Loading…</div>;
  const c: Config = state.config;
  const installed = (a: AgentId) => state.agents.find((x) => x.agent === a)?.installed;
  const AgentSelect = ({ value, onChange, label }: { value: AgentId; onChange: (a: AgentId) => void; label: string }) => (
    <div className="field"><label>{label}</label>
      <select value={value} onChange={(e) => onChange(e.target.value as AgentId)}>
        {AGENTS.map((a) => <option key={a} value={a} disabled={!installed(a)}>{AGENT_LABEL[a]}{installed(a) ? '' : ' (not installed)'}</option>)}
      </select></div>
  );
  const Num = ({ k, label, min, max, hint }: { k: keyof Config; label: string; min: number; max: number; hint: string }) => (
    <div className="field"><label>{label}</label>
      <input type="number" min={min} max={max} defaultValue={c[k] as number} key={`${k}-${c[k]}`}
        onBlur={(e) => { const v = Number(e.target.value); if (v !== c[k]) save({ [k]: v }); }} />
      <span className="faint" style={{ fontSize: 12 }}>{hint}</span></div>
  );

  return (
    <div className="stack" style={{ paddingTop: 20 }}>
      {toast}
      <div><h1 style={{ fontSize: 30 }}>Advanced</h1><p className="muted" style={{ margin: '6px 0 0' }}>You never have to touch these. Every change saves instantly and applies to the next run.</p></div>

      <section className="card stack" style={{ gap: 18 }}>
        <h2 style={{ margin: 0 }}>How you use Foundry</h2>
        <div className="grid2">
          <div className="field"><label>Interface</label>
            <div className="seg" role="group" aria-label="Interface">
              <button className={c.ui === 'cli' ? 'on' : ''} onClick={() => save({ ui: 'cli' }, 'Terminal mode — run `foundry` in a terminal next time')}>Terminal</button>
              <button className={c.ui === 'web' ? 'on' : ''} onClick={() => save({ ui: 'web' }, 'Browser mode')}>Browser</button>
            </div>
            <span className="faint" style={{ fontSize: 12 }}>{c.ui === 'web' ? 'Running `foundry` opens this page.' : 'Running `foundry` asks for your task in the terminal. This page keeps working while Foundry runs.'}</span>
          </div>
          <div className="field"><label>When a plan is ready</label>
            <div className="seg" role="group" aria-label="Autonomy">
              <button className={c.autonomy === 'unattended' ? 'on' : ''} onClick={() => save({ autonomy: 'unattended' })}>Just run it</button>
              <button className={c.autonomy === 'approve' ? 'on' : ''} onClick={() => save({ autonomy: 'approve' })}>Ask me first</button>
            </div>
            <span className="faint" style={{ fontSize: 12 }}>Either way, agents only ever work on a separate branch — your files change only when you press Merge.</span>
          </div>
        </div>
      </section>

      <section className="card stack" style={{ gap: 18 }}>
        <h2 style={{ margin: 0 }}>Who does what</h2>
        <div className="grid2">
          <AgentSelect label="Head agent (plans and supervises)" value={c.head} onChange={(a) => save({ head: a })} />
          <AgentSelect label="Research steps (fallback plan)" value={c.roles.research} onChange={(a) => save({ roles: { research: a } })} />
          <AgentSelect label="Building steps (fallback plan)" value={c.roles.build} onChange={(a) => save({ roles: { build: a } })} />
          <AgentSelect label="Review steps (fallback plan)" value={c.roles.review} onChange={(a) => save({ roles: { review: a } })} />
        </div>
        <span className="faint" style={{ fontSize: 13 }}>The head decides who does what for each task. The role pickers only matter when the head can’t produce a plan.</span>
      </section>

      <section className="card stack" style={{ gap: 18 }}>
        <h2 style={{ margin: 0 }}>Limits</h2>
        <div className="grid2">
          <Num k="maxParallel" label="Agents working at once" min={1} max={8} hint="Read-only steps run side by side; edits always go one at a time." />
          <Num k="maxRounds" label="Follow-up fix rounds" min={0} max={5} hint="How many times the head may add fixes after a failure." />
          <Num k="stageTimeoutMin" label="Max minutes per step" min={1} max={240} hint="Hard stop for any single step." />
          <Num k="stallMin" label="Stop silent agents after (min)" min={1} max={120} hint="If an agent says nothing this long, it’s stopped." />
        </div>
      </section>

      <section className="card">
        <div className="spread"><h2 style={{ margin: 0 }}>Agents &amp; accounts</h2><button className="btn ghost" onClick={async () => { const r = await api.resetPool(); setState((s) => (s ? { ...s, agents: r.agents } : s)); say('Cooldowns cleared'); }}>Clear all cooldowns</button></div>
        {state.agents.map((a) => (
          <div key={a.agent} style={{ marginTop: 16 }}>
            <div className="row"><AgentTag agent={a.agent} /><span className="faint" style={{ fontSize: 13 }}>{a.installed ? `${a.slots.length} ${a.slots.length === 1 ? 'account' : 'accounts'}` : 'not installed'}</span></div>
            {a.slots.map((s) => (
              <div className="slotrow" key={s.id}>
                <span className="mono">{s.id}</span>
                <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.label}</span>
                <span className={`pill ${s.cooldownUntil ? 'bad' : s.busy ? 'run' : 'good'}`}>{s.cooldownUntil ? (s.reason === 'login' ? 'needs login' : `cooling ${Math.ceil((s.cooldownUntil - Date.now()) / 60000)}m`) : s.busy ? 'working' : 'ready'}</span>
                <span className="faint" style={{ fontSize: 12 }}>{s.cooldownUntil ? <button className="btn ghost" style={{ padding: '3px 10px' }} onClick={async () => { const r = await api.resetPool(s.id); setState((st) => (st ? { ...st, agents: r.agents } : st)); }}>Retry now</button> : `${s.uses} runs`}</span>
              </div>
            ))}
          </div>
        ))}
        <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>Accounts of the same agent share one brain and differ only in quota. When one runs out, Foundry switches to the next automatically.</p>
      </section>
    </div>
  );
}
