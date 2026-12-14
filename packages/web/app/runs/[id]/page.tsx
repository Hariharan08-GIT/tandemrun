'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, openEvents, type DiffResult, type RunView } from '../../../lib/api';
import { derive, formatDuration, statusLine, type RunEvt, type StepView } from '../../../lib/derive';
import { useAgentMeta } from '../../../components/AgentMeta';
import { AgentTag, Elapsed, Spinner, StatusPill, useToast } from '../../../components/bits';
import DiffView from '../../../components/DiffView';


export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const [view, setView] = useState<RunView | null>(null);
  const [events, setEvents] = useState<RunEvt[]>([]);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [error, setError] = useState('');
  const [acting, setActing] = useState('');
  const [toast, say] = useToast();
  const { labels } = useAgentMeta();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(() => api.run(id).then(setView, (e) => setError(e instanceof ApiError ? e.message : String(e))), [id]);
  const softRefresh = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(refresh, 250); }, [refresh]);

  useEffect(() => {
    setEvents([]); setView(null); setDiff(null); setError('');
    refresh();
    const close = openEvents(id, (e) => {
      setEvents((prev) => [...prev, e]);
      if (['awaiting_approval', 'plan', 'run_finished', 'cancelled', 'step_started'].includes(e.kind)) softRefresh();
    }, refresh);
    return () => { close(); if (timer.current) clearTimeout(timer.current); };
  }, [id, refresh, softRefresh]);

  const st = useMemo(() => derive(events, labels), [events, labels]);
  const run = view?.run;
  const finished = !!run && run.status !== 'running';
  const canReview = !!run && ['done', 'failed', 'cancelled', 'interrupted'].includes(run.status);

  useEffect(() => {
    if (canReview && !diff) api.diff(id).then(setDiff, () => {});
  }, [canReview, diff, id]);

  async function act(name: string, fn: () => Promise<unknown>, ok: string) {
    setActing(name);
    try { await fn(); say(ok); await refresh(); if (name === 'merge' || name === 'discard') setDiff(null); }
    catch (e) { say(e instanceof ApiError ? e.message : String(e), true); }
    setActing('');
  }

  if (error && !view) return <div className="stack" style={{ paddingTop: 40 }}><Link href="/" className="muted">← Back</Link><div className="banner bad">{error}</div></div>;
  if (!run) return <div className="empty" style={{ paddingTop: 60 }}><Spinner /> Loading…</div>;

  const files = diff?.files ?? [];
  // one lane per agent that has steps, in the order they first appear in the plan (built-ins and custom agents alike)
  const laneAgents = [...new Set(st.steps.map((s) => s.agent))];
  const lanes = laneAgents.map((a) => ({ agent: a, steps: st.steps.filter((s) => s.agent === a) }));
  const stepsDone = st.steps.filter((s) => s.status === 'done').length;
  const verdict = run.status === 'merged' ? 'merged' : run.status === 'discarded' ? 'discarded' : run.ok ? 'ok' : run.status === 'cancelled' ? 'stopped' : 'bad';

  return (
    <div className="stack" style={{ paddingTop: 12 }}>
      {toast}
      <div>
        <Link href="/" className="muted" style={{ fontSize: 14 }}>← All runs</Link>
        <div className="spread" style={{ marginTop: 10, alignItems: 'flex-start' }}>
          <h1 style={{ fontSize: 'clamp(22px,3vw,30px)', maxWidth: 720 }}>{run.task}</h1>
          <div className="row">
            <StatusPill status={run.status} ok={run.ok} />
            <Elapsed from={run.startedAt} to={run.finishedAt} />
            {view?.controllable && run.status === 'running' && (
              <button className="btn danger" disabled={acting === 'cancel'} onClick={() => act('cancel', () => api.cancel(id), 'Stopping…')}>Stop</button>
            )}
          </div>
        </div>
      </div>

      {!finished && (
        <div className="card">
          {st.phase === 'awaiting_approval'
            ? <div className="status"><span className="dot" style={{ background: 'var(--warn)' }} /><span>{statusLine(st, labels)}</span></div>
            : <div className="status"><Spinner /><span className="pulse">{statusLine(st, labels)}</span></div>}
          {run.status === 'running' && !view?.controllable && <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Started from your terminal — you can watch it here, and stop it there.</p>}
          {st.failovers > 0 && <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Switched accounts {st.failovers}× after a quota or login problem — handled automatically.</p>}
        </div>
      )}

      {view?.awaitingApproval && (
        <div className="banner warn">
          <span><b>Ready to start.</b> The plan below has {st.steps.length} steps. Nothing has run yet.</span>
          <span className="row">
            <button className="btn good" disabled={!!acting} onClick={() => act('approve', () => api.approve(id, true), 'Started')}>Run this plan</button>
            <button className="btn danger" disabled={!!acting} onClick={() => act('approve', () => api.approve(id, false), 'Cancelled')}>Cancel</button>
          </span>
        </div>
      )}

      {finished && (
        <div className={`banner ${verdict === 'ok' || verdict === 'merged' ? 'good' : verdict === 'bad' ? 'bad' : 'warn'}`} style={{ alignItems: 'flex-start' }}>
          <div className="verdict" style={{ flex: 1, minWidth: 260 }}>
            <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-.01em' }}>
              {verdict === 'merged' ? 'Merged into your project ✓' : verdict === 'discarded' ? 'Discarded' : verdict === 'ok' ? 'Ready for your review' : verdict === 'stopped' ? 'Stopped' : 'This needs your attention'}
            </div>
            <div className="muted">{run.reason || st.finished?.reason}</div>
            <div className="stats">
              <div className="stat"><b>{files.length || '—'}</b><span>files changed</span></div>
              <div className="stat"><b>{stepsDone}/{st.steps.length}</b><span>steps done</span></div>
              <div className="stat"><b style={{ color: view?.verify ? (view.verify.ok ? 'var(--good)' : 'var(--bad)') : undefined }}>{view?.verify ? (view.verify.ok ? 'passed' : 'failed') : 'n/a'}</b><span>tests</span></div>
              <div className="stat"><b>{formatDuration((run.finishedAt ?? Date.now()) - run.startedAt)}</b><span>total time</span></div>
            </div>
          </div>
          {canReview && (
            <div className="row">
              <button className="btn good" disabled={!!acting || !files.length} onClick={() => act('merge', async () => { const r = await api.merge(id); return r; }, 'Merged into your project')}>Merge changes</button>
              <button className="btn" disabled={!!acting} onClick={() => confirm('Throw away this run’s changes?') && act('discard', () => api.discard(id), 'Discarded')}>Discard</button>
            </div>
          )}
        </div>
      )}

      {lanes.length > 0 && (
        <section>
          <h2>The team{st.planNote ? <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}> — {st.planNote}</span> : null}</h2>
          <div className="lanes">
            {lanes.map((l) => (
              <div className={`lane ${l.steps.some((s) => s.status === 'running') ? '' : finished ? '' : ''}`} key={l.agent}>
                <h3><AgentTag agent={l.agent} />{l.agent === st.head && <span className="pill">head</span>}</h3>
                {l.steps.map((s) => <StepCard key={s.id} s={s} />)}
              </div>
            ))}
          </div>
        </section>
      )}

      {st.verify && !st.verify.ok && (
        <section className="card"><h2>Test output</h2><div className="mono muted">{st.verify.cmd}</div><pre className="out">{st.verify.output}</pre></section>
      )}

      {canReview && diff && (
        <section>
          <h2>What changed</h2>
          <div className="card pad0"><DiffView diff={diff.diff} truncated={diff.truncated} /></div>
          <p className="faint mono" style={{ fontSize: 12 }}>branch {run.branch} · merge yourself: git merge {run.branch}</p>
        </section>
      )}

      <section>
        <details>
          <summary>Activity log ({st.log.length})</summary>
          <div className="card log" style={{ marginTop: 10 }}>
            {st.log.map((l, i) => <div key={i} className={l.tone}><span className="faint mono">{run.startedAt && l.t ? `+${Math.max(0, Math.round((l.t - run.startedAt) / 1000))}s` : ''}</span><span>{l.text}</span></div>)}
          </div>
        </details>
      </section>
    </div>
  );
}

const ACT_ICON: Record<string, string> = { read: '📄', search: '🔎', edit: '✏️', run: '⚙️', web: '🌐', think: '💭', other: '•' };

/** The one line that says what this agent is doing right now, plus its latest words. */
function Now({ s }: { s: StepView }) {
  const a = s.activity[s.activity.length - 1];
  if (!a && !s.say) return <div className="now faint">Getting started…</div>;
  return (
    <div className="now">
      {a && <div className="doing"><span className="ic">{ACT_ICON[a.act] ?? '•'}</span><span className="lbl">{a.label}</span></div>}
      {s.say && <div className="say">“{s.say.length > 220 ? '…' + s.say.slice(-219) : s.say}”</div>}
    </div>
  );
}

function StepCard({ s }: { s: StepView }) {
  const icon = s.status === 'done' ? <span className="plus">✓</span> : s.status === 'failed' ? <span className="minus">✕</span> : s.status === 'running' ? <Spinner /> : s.status === 'skipped' ? <span className="faint">–</span> : <span className="faint">○</span>;
  return (
    <div className={`step ${s.status}`}>
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>{icon}<span className="goal" style={{ flex: 1 }}>{s.goal || `Step ${s.id}`}</span></div>
      <div className="meta">
        <span className={`tag ${s.mode === 'write' ? 'write' : ''}`}>{s.mode === 'write' ? 'edits files' : 'read-only'}</span>
        {s.slot && <span className="mono">{s.slot}</span>}
        {s.needs.length > 0 && <span>after {s.needs.join(', ')}</span>}
        {s.durationMs != null && <span>{formatDuration(s.durationMs)}</span>}
        {s.mode === 'write' && s.status === 'done' && s.changed === false && <span className="pill warn" title="The agent said it was done but no file changed">changed no files</span>}
        {s.status === 'running' && (s.idleSec ?? 0) > 60 && <span style={{ color: 'var(--warn)' }}>quiet for {s.idleSec}s</span>}
      </div>
      {s.status === 'running' && <Now s={s} />}
      {s.summary && s.status !== 'pending' && <div className="sum">{s.summary.replace(/\s+/g, ' ').slice(0, 220)}</div>}
      {s.activity.length > 0 && (
        <details className="acts">
          <summary>{s.status === 'running' ? 'Live activity' : 'What it did'} ({s.activity.length})</summary>
          <ol>{[...s.activity].reverse().map((a, i) => <li key={i}><span className="ic">{ACT_ICON[a.act] ?? '•'}</span><span>{a.label}</span></li>)}</ol>
        </details>
      )}
    </div>
  );
}
