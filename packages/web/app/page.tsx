'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type AppState, type RepoInfo, type RunRow } from '../lib/api';
import { AgentTag, StatusPill, ago } from '../components/bits';
import Health from '../components/Health';
import Welcome from '../components/Welcome';
import { IconAlert, IconCheck, IconFolder } from '../components/icons';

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
  const firstRun = !!state && !state.config.theme;   // nothing chosen yet: show the welcome card
  const showOnboarding = !firstRun && (ready === false || (ready === true && !dismissed && runs.length === 0));

  useEffect(() => {
    if (!repo) return;
    const id = setTimeout(() => { api.repo(repo).then(setInfo, () => setInfo(null)); }, 350);
    return () => clearTimeout(id);
  }, [repo]);

  const missing = state?.agents.filter((a) => !a.installed) ?? [];
  const noAgents = state ? state.agents.every((a) => !a.installed) : false;
  const needsSetup = info && info.exists && (!info.isRepo || !info.hasCommit);
  const needsTrust = !!info && info.isRepo && info.hasCommit && info.trusted === false;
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
  async function trust() {
    setBusy(true); setError('');
    try { await api.trust(repo); setInfo(await api.repo(repo)); } catch (e) { setError(e instanceof ApiError ? e.message : String(e)); }
    setBusy(false);
  }
  async function setup() {
    setBusy(true); setError('');
    try { await api.initRepo(repo); setInfo(await api.repo(repo)); } catch (e) { setError(e instanceof ApiError ? e.message : String(e)); }
    setBusy(false);
  }

  return (
    <div className="stack">
      <section className="hero" aria-labelledby="ask-title">
        <h1 id="ask-title">What shall we <i>build</i> today?</h1>
        <p className="lede">Describe it in plain words. A team of coding agents plans it, builds it, checks it, and hands you the finished work to review.</p>

        {offline && <div className="banner bad" role="alert"><span><b>Tandemrun isn’t running.</b> {offline}</span></div>}
        {noAgents && <div className="banner warn"><span><b>No coding agents found.</b> Install Claude Code, Codex or AGY and sign in once. This page notices by itself within a few seconds.</span></div>}

        {firstRun && <Welcome state={state!} onDone={load} />}
        {showOnboarding && (
          <div className="card stack" style={{ gap: 16, borderColor: ready === false ? 'var(--warn-line)' : undefined }}>
            <div className="spread"><div><h2 className="big">{ready === false ? 'Let’s get you set up' : 'Welcome — all set'}</h2>
              <p className="muted" style={{ marginTop: 4 }}>{ready === false ? 'Fix the items below, then you’re good to go.' : 'A quick check of your agents before the first run.'}</p></div>
              {ready === true && <button className="btn ghost" onClick={() => { localStorage.setItem('tandemrun.onboarded', '1'); setDismissed(true); }}>Hide This</button>}</div>
            <Health compact onReady={setReady} />
          </div>
        )}

        <div className="composer">
          <textarea ref={box} name="task" autoComplete="off" value={task} onChange={(e) => setTask(e.target.value)} placeholder="Add a search box to the header that filters the product list…"
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') go(); }} aria-label="What do you want built?" />
          <div className="composer-foot">
            <div className="chips">
              {editRepo
                ? <span className="chip"><IconFolder /><input autoFocus name="folder" autoComplete="off" spellCheck={false} value={repo} onChange={(e) => setRepo(e.target.value)} onBlur={() => setEditRepo(false)} onKeyDown={(e) => e.key === 'Enter' && setEditRepo(false)} aria-label="Project folder" /></span>
                : <button className="chip" onClick={() => setEditRepo(true)} title="Change project folder"><IconFolder /><b translate="no">{repo || '…'}</b></button>}
              {info?.isRepo && (editTests
                ? <span className="chip"><IconCheck /><input autoFocus name="tests" autoComplete="off" spellCheck={false} placeholder="Test command (blank = none)…" value={testCmd ?? info.testCmd ?? ''} onChange={(e) => setTestCmd(e.target.value)} onBlur={() => setEditTests(false)} onKeyDown={(e) => e.key === 'Enter' && setEditTests(false)} aria-label="Test command" /></span>
                : <button className="chip" onClick={() => setEditTests(true)} title={info.testSource === 'project' ? 'From this project’s .tandemrun.json' : info.testSource === 'detected' ? 'Auto-detected' : 'How Tandemrun checks the work'}><IconCheck />Tests <b translate="no">{effectiveTests ?? 'none found'}</b>{testCmd === null && info.testSource === 'project' && <span className="tag">.tandemrun.json</span>}</button>)}
              {info?.project?.warnings?.length ? <span className="chip" title={info.project.warnings.join('\n')} style={{ color: 'var(--warn)' }}><IconAlert />.tandemrun.json: {info.project.warnings.length} note{info.project.warnings.length > 1 ? 's' : ''}</span> : null}
              {info?.isRepo && info.dirty && <span className="chip" title="Your own uncommitted changes are never touched">Uncommitted changes · safe</span>}
            </div>
            <button className="btn primary" disabled={!task.trim() || busy || !!offline || noAgents || !!needsSetup || needsTrust} onClick={go}>{busy ? 'Starting…' : 'Build It'} <span className="kbd" aria-hidden="true">⌘&nbsp;↵</span></button>
          </div>
        </div>

        {needsTrust && (
          <div className="banner warn">
            <span><b>Do you trust this folder?</b> Agents will read and edit files in <span className="mono" translate="no">{info!.path}</span>, on a separate git branch. Nothing reaches your files until you merge (new, empty projects are merged for you).</span>
            <button className="btn" onClick={trust} disabled={busy}>Trust This Folder</button>
          </div>
        )}
        {needsSetup && (
          <div className="banner warn">
            <span><b>{info!.isRepo ? 'This project has no commits yet.' : 'This folder isn’t a git project yet.'}</b> Tandemrun works on a safe copy and needs git to do that. It will save what’s here as a first snapshot.</span>
            <button className="btn" onClick={setup} disabled={busy}>Set It Up for Me</button>
          </div>
        )}
        {info && !info.exists && <div className="err" role="alert">That folder doesn’t exist.</div>}
        {error && <div className="err" role="alert">{error}</div>}

        <div className="try"><span>Try</span>{EXAMPLES.map((x) => <button key={x} onClick={() => { setTask(x); box.current?.focus(); }}>{x}</button>)}</div>
      </section>

      <section aria-labelledby="team-h">
        <h2 id="team-h" style={{ marginBottom: 14 }}>Your Team</h2>
        <div className="team-strip">
          {state?.agents.map((a) => {
            const ready = a.slots.filter((s) => !s.cooldownUntil).length;
            return (
              <Link href="/advanced" key={a.agent} className={`tile ${a.installed ? '' : 'off'}`}>
                <div className="top"><AgentTag agent={a.agent} /><span className="row" style={{ gap: 6 }}>{a.agent === state.config.head && <span className="pill">head</span>}{!a.canRead && a.installed && <span className="pill warn">edit-only</span>}</span></div>
                <span className="sub">{a.installed ? (a.slots.length > 1 ? `${ready} of ${a.slots.length} accounts ready` : 'Ready') : 'Not installed'}</span>
              </Link>
            );
          })}
        </div>
        {state && missing.length === 0 && <p className="faint" style={{ fontSize: 13, marginTop: 12 }}>{state.config.autonomy === 'approve' ? 'Asks before running a plan.' : 'Runs on its own.'} {state.config.autoMerge === 'always' ? 'Merges finished work automatically.' : state.config.autoMerge === 'new' ? 'New projects get their files automatically.' : 'Finished work waits for your review.'}</p>}
      </section>

      <section aria-labelledby="recent-h">
        <h2 id="recent-h" style={{ marginBottom: 14 }}>Recent Runs</h2>
        <div className="card pad0">
          {runs.length === 0 ? <div className="empty">Nothing yet. Describe something above and press Build It.</div> : (
            <div className="list">
              {runs.map((r) => (
                <Link href={`/runs/${r.id}`} className="item" key={r.id}>
                  <span className={`dot ${r.status === 'done' || r.status === 'merged' ? 'ok' : r.status === 'running' ? 'live' : r.status === 'discarded' ? '' : 'off'}`} aria-hidden="true" />
                  <span className="t">{r.task}</span>
                  <span className="row" style={{ gap: 14, flexWrap: 'nowrap' }}><span className="faint num" style={{ fontSize: 12.5 }}>{ago(r.startedAt)}</span><StatusPill status={r.status} ok={r.ok} /></span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
