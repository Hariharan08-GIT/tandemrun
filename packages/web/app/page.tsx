'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type AppState, type RepoInfo, type RunRow } from '../lib/api';
import { AgentTag, StatusPill, ago } from '../components/bits';
import Health from '../components/Health';

const EXAMPLES = ['Add a dark mode toggle', 'Write tests for the utils folder', 'Fix the failing login test', 'Add pagination to the users API'];

export default function Home() {
  const router = useRouter();
  const [state, setState] = useState<AppState | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [task, setTask] = useState('');
  const [repo, setRepo] = useState('');
  const [editRepo, setEditRepo] = useState(false);
  const [info, setInfo] = useState<RepoInfo | null>(null);
  const [testCmd, setTestCmd] = useState<string | null>(null); // null = auto-detected
  const [editTests, setEditTests] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const box = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try { const [s, r] = await Promise.all([api.state(), api.runs()]); setState(s); setRuns(r); setOffline(null); if (!repo) setRepo(s.defaultRepo); }
    catch (e) { setOffline(e instanceof ApiError ? e.message : 'Cannot reach Tandemrun'); }
  }, [repo]);
  useEffect(() => { load(); const i = setInterval(load, 4000); return () => clearInterval(i); }, [load]);
  useEffect(() => { box.current?.focus(); setDismissed(localStorage.getItem('tandemrun.onboarded') === '1'); api.doctor().then((d) => setReady(d.ready), () => {}); }, []);
  const showOnboarding = ready === false || (ready === true && !dismissed && runs.length === 0);

  useEffect(() => {
    if (!repo) return;
    const id = setTimeout(() => { api.repo(repo).then(setInfo, () => setInfo(null)); }, 350);
    return () => clearTimeout(id);
  }, [repo]);

  const missing = state?.agents.filter((a) => !a.installed) ?? [];
  const noAgents = state ? state.agents.every((a) => !a.installed) : false;
  const needsSetup = info && info.exists && (!info.isRepo || !info.hasCommit);
  const effectiveTests = testCmd ?? info?.testCmd ?? null;

  async function go() {
    if (!task.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const { id } = await api.start({ task, repo, ...(testCmd !== null ? { testCmd } : {}) });
      router.push(`/runs/${id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setBusy(false);
    }
  }
  async function setup() {
    setBusy(true); setError('');
    try { await api.initRepo(repo); setInfo(await api.repo(repo)); } catch (e) { setError(e instanceof ApiError ? e.message : String(e)); }
    setBusy(false);
  }

  return (
    <div className="stack">
      <section className="hero">
        <h1>What do you want built?</h1>
        <p>Describe it in plain words. A team of coding agents plans it, builds it, checks it, and hands you a finished branch to review.</p>

        {offline && <div className="banner bad"><span><b>Tandemrun isn’t running.</b> {offline}</span></div>}
        {noAgents && <div className="banner warn"><span><b>No coding agents found.</b> Install Claude Code, Codex or AGY, then reload.</span></div>}

        {showOnboarding && (
          <div className="card stack" style={{ gap: 14, borderColor: ready === false ? 'rgba(242,193,78,.5)' : 'var(--line2)' }}>
            <div className="spread"><div><b style={{ fontSize: 17 }}>{ready === false ? 'Let’s get you set up' : 'Welcome — everything looks ready'}</b>
              <div className="muted" style={{ fontSize: 14 }}>{ready === false ? 'Fix the items below, then you’re good to go.' : 'Quick check of your agents before the first run.'}</div></div>
              {ready === true && <button className="btn ghost" onClick={() => { localStorage.setItem('tandemrun.onboarded', '1'); setDismissed(true); }}>Hide this</button>}</div>
            <Health compact onReady={setReady} />
          </div>
        )}

        <div className="ask">
          <textarea ref={box} value={task} onChange={(e) => setTask(e.target.value)} placeholder="e.g. Add a search box to the header that filters the product list"
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') go(); }} aria-label="What do you want built?" />
          <div className="ask-foot">
            <div className="chips">
              {editRepo
                ? <span className="chip"><input autoFocus value={repo} onChange={(e) => setRepo(e.target.value)} onBlur={() => setEditRepo(false)} onKeyDown={(e) => e.key === 'Enter' && setEditRepo(false)} aria-label="Project folder" /></span>
                : <button className="chip" onClick={() => setEditRepo(true)} title="Change project folder">📁 <b>{repo || '…'}</b></button>}
              {info?.isRepo && (editTests
                ? <span className="chip"><input autoFocus placeholder="test command (blank = none)" value={testCmd ?? info.testCmd ?? ''} onChange={(e) => setTestCmd(e.target.value)} onBlur={() => setEditTests(false)} onKeyDown={(e) => e.key === 'Enter' && setEditTests(false)} aria-label="Test command" /></span>
                : <button className="chip" onClick={() => setEditTests(true)} title={info.testSource === 'project' ? 'From this project’s .tandemrun.json' : info.testSource === 'detected' ? 'Auto-detected' : 'How Tandemrun checks the work'}>✓ Tests: <b>{effectiveTests ?? 'none found'}</b>{testCmd === null && info.testSource === 'project' && <span className="tag">.tandemrun.json</span>}</button>)}
              {info?.project?.warnings?.length ? <span className="chip" title={info.project.warnings.join('\n')} style={{ color: 'var(--warn)' }}>⚠ .tandemrun.json: {info.project.warnings.length} note{info.project.warnings.length > 1 ? 's' : ''}</span> : null}
              {info?.isRepo && info.dirty && <span className="chip" title="Your own uncommitted changes are never touched">● uncommitted changes (safe)</span>}
            </div>
            <button className="btn primary" disabled={!task.trim() || busy || !!offline || noAgents || !!needsSetup} onClick={go}>{busy ? 'Starting…' : 'Build it'} <span style={{ opacity: .6, fontWeight: 500, fontSize: 12 }}>⌘↵</span></button>
          </div>
        </div>

        {needsSetup && (
          <div className="banner warn">
            <span><b>{info!.isRepo ? 'This project has no commits yet.' : 'This folder isn’t a git project yet.'}</b> Tandemrun works on a safe copy and needs git to do that. It will save what’s here as a first snapshot.</span>
            <button className="btn" onClick={setup} disabled={busy}>Set it up for me</button>
          </div>
        )}
        {info && !info.exists && <div className="err">That folder doesn’t exist.</div>}
        {error && <div className="err" role="alert">{error}</div>}

        <div className="chips">{EXAMPLES.map((x) => <button key={x} className="chip" onClick={() => { setTask(x); box.current?.focus(); }}>{x}</button>)}</div>
      </section>

      <section>
        <h2>Your team</h2>
        <div className="row" style={{ gap: 12, alignItems: 'stretch' }}>
          {state?.agents.map((a) => {
            const ready = a.slots.filter((s) => !s.cooldownUntil).length;
            return (
              <Link href="/advanced" key={a.agent} className="card" style={{ padding: '12px 16px', minWidth: 190, opacity: a.installed ? 1 : .5 }}>
                <div className="spread"><AgentTag agent={a.agent} />{a.agent === state.config.head && <span className="pill">head</span>}{!a.canRead && a.installed && <span className="pill warn">edit-only</span>}</div>
                <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {a.installed ? (a.slots.length > 1 ? `${ready} of ${a.slots.length} accounts ready` : 'ready') : 'not installed'}
                </div>
              </Link>
            );
          })}
          {state && missing.length === 0 && <span className="faint" style={{ fontSize: 13 }}>Mode: {state.config.autonomy === 'approve' ? 'asks before running' : 'runs on its own'}</span>}
        </div>
      </section>

      <section>
        <h2>Recent</h2>
        <div className="card pad0">
          {runs.length === 0 ? <div className="empty">Nothing yet. Describe something above and press Build it.</div> : (
            <div className="list">
              {runs.map((r) => (
                <Link href={`/runs/${r.id}`} className="item" key={r.id}>
                  <span className={`dot ${r.status === 'done' || r.status === 'merged' ? 'ok' : r.status === 'running' ? '' : 'off'}`} />
                  <span className="t">{r.task}</span>
                  <span className="row" style={{ gap: 12 }}><span className="faint" style={{ fontSize: 12 }}>{ago(r.startedAt)}</span><StatusPill status={r.status} ok={r.ok} /></span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
