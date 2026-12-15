'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, openEvents, type DiffResult, type RunView } from '../../../lib/api';
import { derive, formatDuration, statusLine, type RunEvt } from '../../../lib/derive';
import { useAgentMeta } from '../../../components/AgentMeta';
import { Elapsed, Spinner, StatusPill, useToast } from '../../../components/bits';
import { AgentsStrip, StepRail } from '../../../components/RunParts';
import { IconArrowLeft } from '../../../components/icons';
import DiffView from '../../../components/DiffView';
import { VerbosityControl } from '../../../components/Verbosity';


export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [follow, setFollow] = useState('');
  const [sending, setSending] = useState(false);
  const [expanded, setExpanded] = useState(false);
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
    if ((canReview || run?.status === 'merged') && !diff) api.diff(id).then(setDiff, () => {});
  }, [canReview, run?.status, diff, id]);

  async function act(name: string, fn: () => Promise<unknown>, ok: string) {
    setActing(name);
    try { await fn(); say(ok); await refresh(); if (name === 'merge' || name === 'discard') setDiff(null); }
    catch (e) { say(e instanceof ApiError ? e.message : String(e), true); }
    setActing('');
  }

  async function sendFollow() {
    const text = follow.trim();
    if (!text || sending) return;
    setSending(true);
    try { const r = await api.start({ task: text, after: id }); router.push(`/runs/${r.id}`); }
    catch (e) { say(e instanceof ApiError ? e.message : String(e), true); setSending(false); }
  }

  if (error && !view) return <div className="stack" style={{ paddingTop: 40 }}><Link href="/" className="back"><IconArrowLeft />Back</Link><div className="banner bad" role="alert">{error}</div></div>;
  if (!run) return <div className="empty" style={{ paddingTop: 80 }}><Spinner /> Loading…</div>;

  const files = diff?.files ?? [];
  const stepsDone = st.steps.filter((s) => s.status === 'done').length;
  const verdict = run.status === 'merged' ? 'merged' : run.status === 'discarded' ? 'discarded' : run.ok ? 'ok' : run.status === 'cancelled' ? 'stopped' : 'bad';
  const tone = verdict === 'ok' || verdict === 'merged' ? 'good' : verdict === 'bad' ? 'bad' : verdict === 'stopped' ? 'warn' : '';
  const headline = verdict === 'merged' ? 'Merged into your project' : verdict === 'discarded' ? 'Discarded' : verdict === 'ok' ? 'Ready for your review' : verdict === 'stopped' ? 'Stopped' : 'This needs your attention';

  return (
    <div className="stack" style={{ paddingTop: 8 }}>
      {toast}
      <header className="run-head">
        <Link href="/" className="back"><IconArrowLeft />All runs</Link>
        <h1 className={`title ${expanded ? '' : 'clamp'}`}>{run.task}</h1>
        {run.task.length > 140 && <button className="linkbtn" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>{expanded ? 'Show Less' : 'Show Full Request'}</button>}
        <div className="run-meta">
          <StatusPill status={run.status} ok={run.ok} />
          <Elapsed from={run.startedAt} to={run.finishedAt} />
          <span className="sep" style={{ flex: 1 }} />
          {view?.controllable && run.status === 'running' && (
            <button className="btn danger" disabled={acting === 'cancel'} onClick={() => act('cancel', () => api.cancel(id), 'Stopping…')}>Stop</button>
          )}
        </div>
      </header>

      {!finished && (
        <div className={`live ${st.phase === 'awaiting_approval' ? '' : 'on'}`} role="status" aria-live="polite">
          {st.phase === 'awaiting_approval' ? <span className="dot" style={{ background: 'var(--warn)' }} aria-hidden="true" /> : <Spinner />}
          <div className="grow">
            <div className={`txt ${st.phase === 'awaiting_approval' ? '' : 'pulse'}`}>{statusLine(st, labels)}</div>
            {run.status === 'running' && !view?.controllable && <small>Started from your terminal. You can watch it here, and stop it there.</small>}
            {st.failovers > 0 && <small>Switched accounts {st.failovers}× after a quota or login problem. Handled automatically.</small>}
          </div>
        </div>
      )}

      {view?.awaitingApproval && (
        <div className="banner warn">
          <span><b>Ready to start.</b> The plan below has {st.steps.length} steps. Nothing has run yet.</span>
          <span className="row">
            <button className="btn primary" style={{ minHeight: 36 }} disabled={!!acting} onClick={() => act('approve', () => api.approve(id, true), 'Started')}>Run This Plan</button>
            <button className="btn danger" disabled={!!acting} onClick={() => act('approve', () => api.approve(id, false), 'Cancelled')}>Cancel</button>
          </span>
        </div>
      )}

      {finished && (
        <section className={`verdict ${tone}`} aria-labelledby="verdict-h">
          <div className="spread" style={{ alignItems: 'flex-start', gap: 20 }}>
            <div style={{ display: 'grid', gap: 8, minWidth: 0, flex: '1 1 320px' }}>
              <h2 id="verdict-h" className="big">{headline}</h2>
              <p className="muted" style={{ maxWidth: 560 }}>{run.reason || st.finished?.reason}</p>
              {verdict === 'merged' && <p className="where">Your files are in {run.repo}</p>}
            </div>
            {canReview && (
              <div className="row">
                <button className="btn good" disabled={!!acting || !files.length} onClick={() => act('merge', async () => { const r = await api.merge(id); return r; }, 'Merged into your project')}>Merge Changes</button>
                <button className="btn" disabled={!!acting} onClick={() => confirm('Throw away this run’s changes?') && act('discard', () => api.discard(id), 'Discarded')}>Discard</button>
              </div>
            )}
          </div>
          <div className="stats">
            <div className="stat"><b>{files.length || '—'}</b><span>Files changed</span></div>
            <div className="stat"><b>{stepsDone}/{st.steps.length}</b><span>Steps done</span></div>
            <div className="stat"><b style={{ color: view?.verify ? (view.verify.ok ? 'var(--good)' : 'var(--bad)') : undefined }}>{view?.verify ? (view.verify.ok ? 'Passed' : 'Failed') : 'n/a'}</b><span>Tests</span></div>
            <div className="stat"><b>{formatDuration((run.finishedAt ?? Date.now()) - run.startedAt)}</b><span>Total time</span></div>
          </div>
        </section>
      )}

      {st.steps.length > 0 && !finished && <AgentsStrip st={st} labels={labels} />}

      {st.steps.length > 0 && (
        <section aria-labelledby="plan-h">
          <div className="spread" style={{ alignItems: 'flex-end', marginBottom: 6 }}><h2 id="plan-h">The Plan</h2><VerbosityControl /></div>
          {st.planNote && <p className="plan-note">{st.planNote}</p>}
          <StepRail st={st} />
        </section>
      )}

      {st.verify && !st.verify.ok && (
        <section className="card"><h2>Test Output</h2><div className="mono muted" style={{ marginTop: 6 }}>{st.verify.cmd}</div><pre className="out">{st.verify.output}</pre></section>
      )}

      {(canReview || run.status === 'merged') && diff && (
        <section aria-labelledby="diff-h">
          <h2 id="diff-h" style={{ marginBottom: 14 }}>{run.status === 'merged' ? 'What Was Merged' : 'What Changed'}</h2>
          <div className="card pad0"><DiffView diff={diff.diff} truncated={diff.truncated} /></div>
          {run.status !== 'merged' && <p className="faint mono" style={{ marginTop: 12 }}>branch {run.branch} · merge yourself: tandemrun merge {run.id}</p>}
        </section>
      )}

      {finished && (
        <section className="followup" aria-labelledby="follow-h">
          <h2 id="follow-h" className="sr-only">Continue</h2>
          <textarea name="followup" autoComplete="off" value={follow} onChange={(e) => setFollow(e.target.value)} aria-label="Ask for a change or the next step"
            placeholder={run.status === 'merged' ? 'What should we do next? It builds on the merged work…' : 'Ask for a change or the next step. It builds on this run’s work…'}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') sendFollow(); }} />
          <div className="spread">
            <span className="faint" style={{ fontSize: 12.5 }}>{run.status === 'merged' || run.status === 'discarded' ? 'Starts a new run in the same project.' : 'Starts a new run on top of these changes. Merge them together later.'}</span>
            <button className="btn primary" disabled={!follow.trim() || sending} onClick={sendFollow}>{sending ? 'Starting…' : 'Continue'} <span className="kbd" aria-hidden="true">⌘&nbsp;↵</span></button>
          </div>
        </section>
      )}

      <section>
        <details>
          <summary>Activity log ({st.log.length})</summary>
          <div className="card log" style={{ marginTop: 12 }}>
            {st.log.map((l, i) => <div key={i} className={l.tone}><span className="faint mono">{run.startedAt && l.t ? `+${Math.max(0, Math.round((l.t - run.startedAt) / 1000))}s` : ''}</span><span>{l.text}</span></div>)}
          </div>
        </details>
      </section>
    </div>
  );
}
