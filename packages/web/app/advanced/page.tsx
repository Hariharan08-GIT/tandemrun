'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type AppState, type CalibrationView, type Config, type ModelsView, type PresetView } from '../../lib/api';
import { AgentTag, useToast } from '../../components/bits';
import Health from '../../components/Health';
import { AgentCard, AgentSelect, AutoText, CalibrationPanel, NumField, Presets } from '../../components/Customize';

export default function Advanced() {
  const [state, setState] = useState<AppState | null>(null);
  const [models, setModels] = useState<ModelsView | null>(null);
  const [presets, setPresets] = useState<PresetView[]>([]);
  const [cal, setCal] = useState<CalibrationView | null>(null);
  const [error, setError] = useState('');
  const [toast, say] = useToast();

  const load = useCallback(() => Promise.all([api.state(), api.presets(), api.calibration()]).then(([s, p, c]) => { setState(s); setPresets(p); setCal(c); }, (e) => setError(e instanceof ApiError ? e.message : String(e))), []);
  useEffect(() => { load(); api.models().then(setModels, () => {}); }, [load]);
  const running = !!cal?.job?.running;
  useEffect(() => { const i = setInterval(load, running ? 1500 : 5000); return () => clearInterval(i); }, [load, running]);

  async function save(patch: Record<string, unknown>, msg = 'Saved') {
    try { await api.setConfig(patch); say(msg); await load(); }
    catch (e) { say(e instanceof ApiError ? e.message : String(e), true); }
  }

  if (error && !state) return <div className="banner bad" style={{ marginTop: 40 }}>{error}</div>;
  if (!state) return <div className="empty">Loading…</div>;
  const c: Config = state.config;
  return (
    <div className="stack" style={{ paddingTop: 20 }}>
      {toast}
      <div style={{ display: 'grid', gap: 10 }}><h1 className="title">Advanced</h1><p className="lede" style={{ fontSize: 15.5 }}>You never have to touch these. Every change saves instantly and applies to the next run.</p></div>
      <nav className="subnav" aria-label="Sections">
        {[['health', 'Health'], ['presets', 'Presets'], ['team', 'Your Team'], ['custom', 'Custom Agents'], ['rules', 'House Rules'], ['calibration', 'Calibration'], ['limits', 'Limits'], ['accounts', 'Accounts']].map(([id, l]) => <a key={id} href={`#${id}`}>{l}</a>)}
      </nav>

      <section className="card stack" style={{ gap: 18 }}>
        <h2 style={{ margin: 0 }}>How You Use Tandemrun</h2>
        <div className="grid2">
          <div className="field"><span className="lbl">Interface</span>
            <div className="seg" role="group" aria-label="Interface">
              <button className={c.ui === 'cli' ? 'on' : ''} onClick={() => save({ ui: 'cli' }, 'Terminal mode — run `tandemrun` in a terminal next time')}>Terminal</button>
              <button className={c.ui === 'web' ? 'on' : ''} onClick={() => save({ ui: 'web' }, 'Browser mode')}>Browser</button>
            </div>
            <span className="faint" style={{ fontSize: 12 }}>{c.ui === 'web' ? 'Running `tandemrun` opens this page.' : 'Running `tandemrun` asks for your task in the terminal. This page keeps working while Tandemrun runs.'}</span>
          </div>
          <div className="field"><span className="lbl">When a plan is ready</span>
            <div className="seg" role="group" aria-label="Autonomy">
              <button className={c.autonomy === 'unattended' ? 'on' : ''} onClick={() => save({ autonomy: 'unattended' })}>Just run it</button>
              <button className={c.autonomy === 'approve' ? 'on' : ''} onClick={() => save({ autonomy: 'approve' })}>Ask me first</button>
            </div>
            <span className="faint" style={{ fontSize: 12 }}>Either way, agents work on a separate branch, away from your files.</span>
          </div>
          <div className="field"><span className="lbl">Finished work goes into your project</span>
            <div className="seg" role="group" aria-label="Merge finished work">
              <button className={c.autoMerge === 'never' ? 'on' : ''} onClick={() => save({ autoMerge: 'never' })}>Ask Me First</button>
              <button className={c.autoMerge === 'new' ? 'on' : ''} onClick={() => save({ autoMerge: 'new' })}>New Projects</button>
              <button className={c.autoMerge === 'always' ? 'on' : ''} onClick={() => save({ autoMerge: 'always' })}>Always</button>
            </div>
            <span className="faint" style={{ fontSize: 12 }}>{c.autoMerge === 'always' ? 'Every successful run is merged for you (skipped if you have uncommitted changes).' : c.autoMerge === 'never' ? 'You review the changes and press Merge Changes yourself.' : 'A brand-new, empty project gets its files straight away. Existing projects wait for your review.'}</span>
          </div>
        </div>
      </section>

      <section id="health" className="card stack" style={{ gap: 14 }}>
        <h2 style={{ margin: 0 }}>Health Check</h2>
        <Health />
      </section>

      <section id="presets" className="card stack" style={{ gap: 14 }}>
        <h2 style={{ margin: 0 }}>Presets</h2>
        <Presets presets={presets} onApply={(n) => api.applyPreset(n).then(() => { say('Preset applied'); load(); }, (e) => say(e.message, true))} />
      </section>

      <section id="team" className="stack" style={{ gap: 14 }}>
        <div className="spread"><h2 style={{ margin: 0 }}>Your Team</h2>
          <div className="row" style={{ gap: 12 }}>
            <AgentSelect agents={state.agents} needsRead label="Head agent" value={c.head} onChange={(a) => save({ head: a })} />
          </div></div>
        <div className="team">
          {state.agents.map((x) => <AgentCard key={x.agent} agent={x.agent} info={x} config={c} models={models} cal={cal} save={save} />)}
        </div>
        <details><summary>Fallback roles (used only if the head can’t produce a plan)</summary>
          <div className="grid2" style={{ marginTop: 12 }}>
            <AgentSelect agents={state.agents} needsRead label="Research" value={c.roles.research} onChange={(a) => save({ roles: { research: a } })} />
            <AgentSelect agents={state.agents} label="Building" value={c.roles.build} onChange={(a) => save({ roles: { build: a } })} />
            <AgentSelect agents={state.agents} needsRead label="Review" value={c.roles.review} onChange={(a) => save({ roles: { review: a } })} />
          </div>
        </details>
      </section>

      <section id="custom" className="card stack" style={{ gap: 12 }}>
        <div className="spread"><h2 style={{ margin: 0 }}>Custom Agents</h2>
          <button className="btn" onClick={() => api.reloadAgents().then(() => { say('Agents reloaded'); load(); }, (e) => say(e.message, true))}>Reload Agents</button></div>
        <p className="muted" style={{ margin: 0 }}>Any command-line coding agent can join the team with a small JSON file. Create one with <span className="mono">tandemrun agent new &lt;id&gt; --command "mytool {'{prompt}'}"</span>, then reload here.</p>
        {state.agents.filter((a) => a.custom).map((a) => (
          <div className="slotrow" key={a.agent} style={{ gridTemplateColumns: '140px 1fr auto' }}>
            <AgentTag agent={a.agent} /><span className="muted" style={{ fontSize: 13 }}>{a.canRead ? 'can plan, research and review' : 'edit-only (cannot run read-only)'}</span>
            <span className={`pill ${a.installed ? 'good' : 'bad'}`}>{a.installed ? 'found' : 'not found'}</span>
          </div>
        ))}
        {state.agents.every((a) => !a.custom) && <span className="faint" style={{ fontSize: 13 }}>No custom agents yet.</span>}
        {state.agentErrors.map((e) => <div key={e.file} className="banner warn" style={{ padding: '10px 14px' }}><span><b>{e.file}</b> was ignored: {e.error}</span></div>)}
        {state.agentsDir && <span className="faint mono" style={{ fontSize: 12 }}>{state.agentsDir}</span>}
      </section>

      <section id="rules" className="card stack" style={{ gap: 18 }}>
        <h2 style={{ margin: 0 }}>House Rules</h2>
        <AutoText label="For every agent, every step" value={c.instructions.global} max={4000} rows={4} placeholder="e.g. Use TypeScript. Follow the existing code style. Add a test for every bug fix. Never edit files under /vendor." hint="Added to each step’s instructions." onSave={(v) => save({ instructions: { global: v } })} />
        <AutoText label="For the head agent’s planning and decisions" value={c.instructions.head} max={2000} rows={3} placeholder="e.g. Keep plans to 4 steps or fewer. Always finish with a review step."
          hint="Only the planner sees this." onSave={(v) => save({ instructions: { head: v } })} />
        <span className="faint" style={{ fontSize: 13 }}>Per-agent rules live on each agent’s card above.</span>
      </section>

      <section id="calibration" className="card stack" style={{ gap: 14 }}>
        <h2 style={{ margin: 0 }}>Calibration</h2>
        <CalibrationPanel cal={cal} config={c} agents={state.agents} save={save} onChanged={load} say={say} />
      </section>

      <section id="limits" className="card stack" style={{ gap: 18 }}>
        <h2 style={{ margin: 0 }}>Limits</h2>
        <div className="grid2">
          <NumField value={c.maxParallel} label="Agents working at once" min={1} max={8} hint="Read-only steps run side by side; edits always go one at a time." onSave={(n) => save({ maxParallel: n })} />
          <NumField value={c.maxRounds} label="Follow-up fix rounds" min={0} max={5} hint="How many times the head may add fixes after a failure." onSave={(n) => save({ maxRounds: n })} />
          <NumField value={c.stageTimeoutMin} label="Max minutes per step" min={1} max={240} hint="Hard stop for any single step." onSave={(n) => save({ stageTimeoutMin: n })} />
          <NumField value={c.stallMin} label="Stop silent agents after (min)" min={1} max={120} hint="If an agent says nothing this long, it’s stopped." onSave={(n) => save({ stallMin: n })} />
        </div>
      </section>

      <section id="accounts" className="card">
        <div className="spread"><h2 style={{ margin: 0 }}>Accounts</h2><button className="btn ghost" onClick={async () => { await api.resetPool(); say('Cooldowns cleared'); load(); }}>Clear All Cooldowns</button></div>
        {state.agents.map((a) => (
          <div key={a.agent} style={{ marginTop: 16 }}>
            <div className="row"><AgentTag agent={a.agent} /><span className="faint" style={{ fontSize: 13 }}>{a.installed ? `${a.slots.length} ${a.slots.length === 1 ? 'account' : 'accounts'}` : 'not installed'}</span></div>
            {a.slots.map((s) => (
              <div className="slotrow" key={s.id}>
                <span className="mono">{s.id}</span>
                <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.label}</span>
                <span className={`pill ${s.cooldownUntil ? 'bad' : s.busy ? 'run' : 'good'}`}>{s.cooldownUntil ? (s.reason === 'login' ? 'needs login' : `cooling ${Math.ceil((s.cooldownUntil - Date.now()) / 60000)}m`) : s.busy ? 'working' : 'ready'}</span>
                <span className="faint" style={{ fontSize: 12 }}>{s.cooldownUntil ? <button className="btn ghost" style={{ padding: '3px 10px' }} onClick={async () => { await api.resetPool(s.id); load(); }}>Retry now</button> : `${s.uses} ${s.uses === 1 ? "run" : "runs"}`}</span>
              </div>
            ))}
          </div>
        ))}
        <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>Accounts of the same agent share one brain and differ only in quota. When one runs out, Tandemrun switches to the next automatically.</p>
      </section>
    </div>
  );
}
