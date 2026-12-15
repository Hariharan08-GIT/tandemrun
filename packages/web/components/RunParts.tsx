'use client';
import { Fragment, useState } from 'react';
import { agentLabel, agentStates, formatDuration, messageText, plainText, shows, type AgentState, type FeedItem, type Labels, type RunState, type StepView, type Verbosity } from '../lib/derive';
import { useVerbosity } from './Verbosity';
import { AgentTag, Spinner } from './bits';
import { IconCheck, IconChevron } from './icons';

const ACT_ICON: Record<string, string> = { read: '📄', search: '🔎', edit: '✏️', run: '⚙️', web: '🌐', think: '💭', other: '•' };

/** One tile per agent on this run: what it is doing right now, or where it stands. */
export function AgentsStrip({ st, labels }: { st: RunState; labels: Labels }) {
  const states = agentStates(st);
  if (!states.length) return null;
  const line = (a: AgentState) => {
    if (a.state === 'working') return <><Spinner />{a.now ?? 'Working…'}</>;
    if (a.state === 'done') return <>Finished {a.total} {a.total === 1 ? 'step' : 'steps'}</>;
    if (a.state === 'failed') return <span style={{ color: 'var(--bad)' }}>A step failed</span>;
    return <>Waiting · {a.done}/{a.total} done</>;
  };
  return (
    <div className="agents-strip" role="list" aria-label="Agents on this run">
      {states.map((a) => (
        <div key={a.agent} className={`agt ${a.state}`} role="listitem">
          <div className="spread" style={{ gap: 8, flexWrap: 'nowrap' }}><AgentTag agent={a.agent} />{a.agent === st.head && <span className="pill">head</span>}</div>
          <div className="state" aria-label={agentLabel(a.agent, labels)}>{line(a)}</div>
        </div>
      ))}
    </div>
  );
}

function Node({ status }: { status: StepView['status'] }) {
  return <span className="node" aria-hidden="true">{status === 'done' ? <IconCheck /> : status === 'failed' ? '✕' : null}</span>;
}

const STATUS_WORD: Record<string, string> = { pending: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', skipped: 'Skipped' };

/** Long output: the first lines, and a button for the rest (no scroll box inside the page). */
function Lines({ text, cls, max = 12 }: { text: string; cls: string; max?: number }) {
  const [all, setAll] = useState(false);
  const lines = text.replace(/\s+$/, '').split('\n');
  const hidden = !all && lines.length > max;
  return (
    <div className={`tr-body ${cls}`}>
      <pre>{(hidden ? lines.slice(0, max) : lines).map((l, i) => <span key={i} className={cls === 'change' ? (l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '') : ''}>{l}{cls === 'change' ? '' : '\n'}</span>)}</pre>
      {lines.length > max && <button className="linkbtn" onClick={() => setAll(!all)} aria-expanded={all}>{all ? 'Show Less' : `Show ${lines.length - max} More Lines`}</button>}
    </div>
  );
}

/** Everything one agent did and said, in order. What shows depends on how much the person asked to see. */
function Transcript({ items, level, running }: { items: FeedItem[]; level: Verbosity; running: boolean }) {
  const visible = items.filter((i) => i.kind === 'act' || (i.kind === 'say' && shows(level, 'detailed')) || (shows(level, 'full') && (i.kind === 'result' || i.kind === 'change' || i.kind === 'thought')));
  if (!visible.length) return null;
  return (
    <div className="transcript" aria-label={running ? 'Live transcript' : 'What it did and said'}>
      {visible.map((i, n) => {
        if (i.kind === 'act') return <div key={n} className="tr act"><span className="ic">{ACT_ICON[i.act ?? 'other'] ?? '•'}</span><span>{i.text}</span></div>;
        if (i.kind === 'say') return <div key={n} className="tr say"><span className="ic" aria-hidden="true">💬</span><div className="tr-text">{messageText(i.text)}</div></div>;
        if (i.kind === 'thought') return <div key={n} className="tr thought"><span className="ic" aria-hidden="true">💭</span><Lines text={i.text} cls="thought" max={6} /></div>;
        if (i.kind === 'change') return <div key={n} className="tr"><span className="ic" aria-hidden="true">✏️</span><Lines text={i.text} cls="change" max={16} /></div>;
        return <div key={n} className="tr"><span className="ic" aria-hidden="true">{i.ok === false ? '⚠️' : '↳'}</span><Lines text={i.text} cls={i.ok === false ? 'result bad' : 'result'} /></div>;
      })}
    </div>
  );
}

function StepRow({ s, waiting }: { s: StepView; waiting: boolean }) {
  const { level } = useVerbosity();
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const rich = shows(level, 'detailed');
  const open = userOpen ?? (s.status === 'failed' || rich);
  const sum = plainText(s.summary);
  // With the full transcript on screen, the step's final answer is already in it: do not print it twice.
  const squash = (t: string) => t.replace(/\s+/g, '');
  const told = rich && open && squash(s.feed.filter((i) => i.kind === 'say').map((i) => i.text).join('')).includes(squash(s.summary).slice(0, 400));
  const last = s.activity[s.activity.length - 1];
  return (
    <li className={`rstep ${s.status}`}>
      <Node status={s.status} />
      <button className="rtoggle" aria-expanded={open} onClick={() => setUserOpen(!open)}>
        <span className="rline">
          <span className="sid">{s.id}</span>
          <AgentTag agent={s.agent} />
          <span className={`tag ${s.mode === 'write' ? 'write' : ''}`}>{s.mode === 'write' ? 'edits files' : 'read-only'}</span>
          <span className="sr-only">{STATUS_WORD[s.status]}</span>
          {waiting && s.status === 'pending' && <span className="faint" style={{ fontSize: 12 }}>waiting for a free account…</span>}
          <span className="sep" />
          {s.durationMs != null && <span className="dur">{formatDuration(s.durationMs)}</span>}
          <IconChevron className="chev" />
        </span>
        <span className={`rgoal ${open ? '' : 'clamp'}`}>{s.goal || `Step ${s.id}`}</span>
      </button>

      {s.status === 'running' && !rich && level !== 'quiet' && (last || s.say) && (
        <div className="now" aria-live="polite">
          {last && <div className="doing"><span className="ic">{ACT_ICON[last.act] ?? '•'}</span><span>{last.label}</span></div>}
          {s.say && <div className="say">“{s.say.length > 220 ? '…' + s.say.slice(-219) : s.say}”</div>}
        </div>
      )}
      {s.status === 'running' && (level === 'quiet' || !last && !s.say) && <div className="now faint">{level === 'quiet' ? 'Working…' : 'Getting started…'}</div>}
      {s.status === 'running' && (s.idleSec ?? 0) > 60 && <div style={{ color: 'var(--warn)', fontSize: 12.5, marginTop: 6 }}>Quiet for {s.idleSec}s</div>}

      {s.status !== 'pending' && s.status !== 'running' && sum && !told && <p className={`rsum ${open ? 'full' : 'clamp'}`}>{open ? plainText(s.summary) : sum}</p>}
      {s.mode === 'write' && s.status === 'done' && s.changed === false && <span className="pill warn warnline" title="The agent said it was done but no file changed">Changed no files</span>}

      {open && rich && <Transcript items={s.feed} level={level} running={s.status === 'running'} />}
      {open && !rich && level !== 'quiet' && s.activity.length > 0 && (
        <div className="acts">
          <span className="faint" style={{ fontSize: 12 }}>{s.status === 'running' ? 'Live activity' : 'What it did'} · {s.activity.length}</span>
          <ol>{[...s.activity].reverse().map((a, i) => <li key={i}><span className="ic">{ACT_ICON[a.act] ?? '•'}</span><span>{a.label}</span></li>)}</ol>
        </div>
      )}
    </li>
  );
}

/** The plan as one vertical rail: a node per step, in order; follow-up rounds get their own divider. */
export function StepRail({ st }: { st: RunState }) {
  let lastRound = 0;
  return (
    <ol className="rail">
      {st.steps.map((s) => {
        const divider = s.round > lastRound ? (lastRound = s.round, <li key={`r${s.round}`} className="round" aria-hidden="true">Follow-up round {s.round}</li>) : null;
        return <Fragment key={s.id}>{divider}<StepRow s={s} waiting={st.waiting.includes(s.id)} /></Fragment>;
      })}
    </ol>
  );
}
