'use client';
import { useEffect, useState } from 'react';
import { api, type AgentInfo, type CalibrationView, type Config, type ModelsView, type PresetView } from '../lib/api';
import { AGENT_LABEL, formatDuration, type AgentId } from '../lib/derive';
import { AgentTag } from './bits';

export type Save = (patch: Record<string, unknown>, msg?: string) => Promise<void>;
const AGENTS: AgentId[] = ['claude', 'codex', 'agy'];
const SKILL_LABEL: Record<string, string> = { code: 'Coding', bugfix: 'Bug fixing', research: 'Research', review: 'Review' };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const COLOR: Record<AgentId, string> = { claude: 'var(--claude)', codex: 'var(--codex)', agy: 'var(--agy)' };

/** A text field that saves when you leave it (not on every keystroke). */
export function AutoText({ value, onSave, rows, max, placeholder, label, hint }: { value: string; onSave: (v: string) => void; rows?: number; max: number; placeholder?: string; label: string; hint?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div className="field">
      <label>{label}</label>
      <textarea className="t" rows={rows ?? 3} maxLength={max} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value.trim() && onSave(v)} />
      <span className="faint" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}><span>{hint}</span><span>{v.length}/{max}</span></span>
    </div>
  );
}

export function Presets({ presets, onApply }: { presets: PresetView[]; onApply: (n: string) => void }) {
  const custom = presets.length > 0 && !presets.some((p) => p.active);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="presets">
        {presets.map((p) => (
          <button key={p.name} className={`preset ${p.active ? 'on' : ''}`} onClick={() => onApply(p.name)} aria-pressed={p.active}>
            <b>{p.label}{p.active && <span className="pill good">active</span>}</b><span>{p.description}</span>
          </button>
        ))}
      </div>
      {custom && <span className="faint" style={{ fontSize: 13 }}>Your settings are customised — picking a preset resets effort and limits (your model choices are kept).</span>}
    </div>
  );
}

export function AgentCard({ agent, info, config, models, cal, save }: { agent: AgentId; info?: AgentInfo; config: Config; models: ModelsView | null; cal: CalibrationView | null; save: Save }) {
  const s = config.agents[agent];
  const efforts = models?.efforts[agent] ?? [];
  const list = models?.[agent] ?? [];
  const sc = cal?.scores[agent];
  const [model, setModel] = useState(s.model);
  useEffect(() => setModel(s.model), [s.model]);
  const installed = info?.installed !== false;
  return (
    <div className={`agentcard ${installed ? '' : 'off'}`}>
      <div className="spread"><AgentTag agent={agent} /><span className="row">{agent === config.head && <span className="pill">head</span>}{!installed && <span className="pill bad">not installed</span>}</span></div>

      <div className="row2">
        <div className="field"><label>Model</label>
          <input className="t" list={`models-${agent}`} value={model} placeholder="default" onChange={(e) => setModel(e.target.value)}
            onBlur={() => model !== s.model && save({ agents: { [agent]: { model } } }, `${AGENT_LABEL[agent]} model saved`)} />
          <datalist id={`models-${agent}`}>{list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</datalist>
        </div>
        <div className="field"><label>Effort</label>
          <select value={s.effort} onChange={(e) => save({ agents: { [agent]: { effort: e.target.value } } }, `${AGENT_LABEL[agent]} effort saved`)} style={{ minWidth: 0 }}>
            <option value="">default</option>{efforts.map((x) => <option key={x} value={x}>{x}</option>)}
          </select></div>
      </div>

      <AutoText label="What the head is told this agent is good at" value={config.strengths[agent]} max={600} rows={3}
        onSave={(v) => save({ strengths: { [agent]: v } }, 'Saved')} hint="Used for planning when there are no measurements." />
      <AutoText label={`Extra rules only for ${AGENT_LABEL[agent]}`} value={config.instructions.byAgent[agent]} max={2000} rows={2}
        placeholder="e.g. Prefer small commits. Never add dependencies." onSave={(v) => save({ instructions: { byAgent: { [agent]: v } } }, 'Saved')} />

      <div className="stack" style={{ gap: 7 }}>
        <div className="spread"><span className="faint" style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.07em', fontWeight: 600 }}>Measured here</span>
          {sc?.stale && <span className="pill warn" title="Model or effort changed since this was measured">out of date</span>}</div>
        {cal && (cal.skills.length ? cal.skills : ['code', 'bugfix', 'research', 'review']).map((k) => {
          const v = sc?.skills[k];
          return (
            <div className="score" key={k}><span>{SKILL_LABEL[k] ?? k}</span>
              <div className={`bar ${v ? '' : 'nodata'}`} style={{ ['--c' as string]: COLOR[agent] }}><i style={{ width: v ? pct(v.score) : '0%' }} /></div>
              <span className="mono" style={{ textAlign: 'right' }}>{v ? pct(v.score) : '–'}</span></div>
          );
        })}
        {!sc && <span className="faint" style={{ fontSize: 12 }}>Not measured yet — run a calibration below.</span>}
      </div>
    </div>
  );
}

export function CalibrationPanel({ cal, config, agents, save, onChanged, say }: { cal: CalibrationView | null; config: Config; agents: AgentInfo[]; save: Save; onChanged: () => void; say: (m: string, bad?: boolean) => void }) {
  const job = cal?.job;
  const running = !!job?.running;
  const p = job?.progress;
  const [only, setOnly] = useState<AgentId | ''>('');
  async function start(mode: 'quick' | 'full') {
    try { await api.startCalibration(mode, only ? [only] : undefined); onChanged(); } catch (e) { say((e as Error).message, true); }
  }
  const installed = agents.filter((a) => a.installed).map((a) => a.agent);
  const taskCount = (mode: 'quick' | 'full') => (cal?.tasks ?? []).filter((t) => mode === 'full' || t.quick).length;
  const nAgents = only ? 1 : installed.length;
  const detailRows = (a: AgentId) => cal?.details[a] ?? [];

  return (
    <div className="stack cal" style={{ gap: 16 }}>
      <p className="muted" style={{ margin: 0 }}>
        Foundry gives each agent small coding, bug-fixing, research and review tasks in throw-away folders and scores them with hidden tests and known answers — no AI judging.
        The head then plans using what your agents are <i>actually</i> good at. It uses real agent calls, so it spends a little quota.
      </p>

      {!running ? (
        <div className="row">
          <button className="btn primary" onClick={() => start('quick')} disabled={!installed.length}>Run quick calibration</button>
          <button className="btn" onClick={() => start('full')} disabled={!installed.length}>Run full</button>
          <select value={only} onChange={(e) => setOnly(e.target.value as AgentId | '')} aria-label="Which agents" style={{ minWidth: 0 }}>
            <option value="">all agents</option>{installed.map((a) => <option key={a} value={a}>{AGENT_LABEL[a]} only</option>)}
          </select>
          <span className="faint" style={{ fontSize: 13 }}>Quick: {taskCount('quick')} tasks × {nAgents} agent{nAgents === 1 ? '' : 's'} (a few minutes). Full: {taskCount('full')} tasks each.</span>
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          <div className="spread"><b>Measuring… {p?.done ?? 0} of {p?.total ?? '…'} tasks</b>
            <button className="btn danger" onClick={() => api.cancelCalibration().then(onChanged, (e) => say(e.message, true))}>Stop</button></div>
          <div className="progress"><i style={{ width: p ? `${Math.round((p.done / Math.max(1, p.total)) * 100)}%` : '3%' }} /></div>
          <div className="row" style={{ gap: 14 }}>{p?.running.map((r) => <span key={r.agent + r.taskId} className="muted" style={{ fontSize: 13 }}><AgentTag agent={r.agent} /> {cal?.tasks.find((t) => t.id === r.taskId)?.title ?? r.taskId}</span>)}</div>
        </div>
      )}
      {job?.error && <div className="err">{job.error}</div>}
      {!running && p?.finished && p.cancelled && <span className="faint">Last run was stopped early; finished tasks were still saved.</span>}

      <table>
        <thead><tr><th>Agent</th>{(cal?.skills ?? []).map((k) => <th key={k}>{SKILL_LABEL[k] ?? k}</th>)}<th>Speed</th><th>Measured with</th></tr></thead>
        <tbody>
          {AGENTS.map((a) => {
            const sc = cal?.scores[a];
            const avg = sc && Object.values(sc.skills).length ? Math.round(Object.values(sc.skills).reduce((x, v) => x + v.avgMs, 0) / Object.values(sc.skills).length) : null;
            return (
              <tr key={a}>
                <td><AgentTag agent={a} /></td>
                {(cal?.skills ?? []).map((k) => { const v = sc?.skills[k]; return (
                  <td key={k}><div className="cell"><b style={{ color: v ? (v.score >= 0.8 ? 'var(--good)' : v.score >= 0.5 ? 'var(--warn)' : 'var(--bad)') : 'var(--faint)' }}>{v ? pct(v.score) : '–'}</b>
                    <div className={`bar ${v ? '' : 'nodata'}`} style={{ ['--c' as string]: COLOR[a] }}><i style={{ width: v ? pct(v.score) : '0%' }} /></div></div></td>
                ); })}
                <td className="mono">{avg ? formatDuration(avg) + '/task' : '–'}</td>
                <td className="faint" style={{ fontSize: 12 }}>{sc ? <>{sc.model || 'default model'}{sc.effort ? `, ${sc.effort}` : ''}{sc.stale && <> <span className="pill warn">out of date</span></>}{sc.errors ? <> <span className="pill bad">{sc.errors} errored</span></> : null}</> : 'not measured'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <details>
        <summary>Task-by-task results</summary>
        <div className="stack" style={{ gap: 10, marginTop: 10 }}>
          {AGENTS.filter((a) => detailRows(a).length).map((a) => (
            <div key={a} className="card" style={{ padding: 12 }}>
              <AgentTag agent={a} />
              {detailRows(a).map((d) => (
                <div key={d.taskId} className="slotrow" style={{ gridTemplateColumns: '150px 56px 1fr' }}>
                  <span className="mono">{d.taskId}</span><b style={{ color: d.status === 'ok' ? undefined : 'var(--bad)' }}>{d.status === 'ok' ? pct(d.score) : 'error'}</b>
                  <span className="muted" style={{ fontSize: 13 }}>{d.detail}</span>
                </div>
              ))}
            </div>
          ))}
          {!AGENTS.some((a) => detailRows(a).length) && <span className="faint">Nothing yet.</span>}
        </div>
      </details>

      <label className="toggle">
        <input type="checkbox" checked={config.useCalibration} onChange={(e) => save({ useCalibration: e.target.checked }, e.target.checked ? 'Planning will use measured scores' : 'Planning will ignore measured scores')} />
        <span>Use measured scores when planning <span className="faint">(the head is told these numbers and the fallback plan picks the best agent per job)</span></span>
      </label>
    </div>
  );
}

export function AgentSelect({ value, onChange, label, installed }: { value: AgentId; onChange: (a: AgentId) => void; label: string; installed: (a: AgentId) => boolean | undefined }) {
  return (
    <div className="field"><label>{label}</label>
      <select value={value} onChange={(e) => onChange(e.target.value as AgentId)}>
        {AGENTS.map((a) => <option key={a} value={a} disabled={!installed(a)}>{AGENT_LABEL[a]}{installed(a) ? '' : ' (not installed)'}</option>)}
      </select></div>
  );
}

export function NumField({ value, label, min, max, hint, onSave }: { value: number; label: string; min: number; max: number; hint: string; onSave: (n: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <div className="field"><label>{label}</label>
      <input type="number" min={min} max={max} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = Number(v); if (Number.isFinite(n) && n !== value) onSave(n); else setV(String(value)); }} />
      <span className="faint" style={{ fontSize: 12 }}>{hint}</span></div>
  );
}
