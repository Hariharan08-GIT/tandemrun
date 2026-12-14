'use client';
import { Fragment, useState } from 'react';
import { agentLabel, agentStates, formatDuration, plainText, type AgentState, type Labels, type RunState, type StepView } from '../lib/derive';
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

function StepRow({ s, waiting }: { s: StepView; waiting: boolean }) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? (s.status === 'failed');
  const sum = plainText(s.summary);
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

      {s.status === 'running' && (last || s.say) && (
        <div className="now" aria-live="polite">
          {last && <div className="doing"><span className="ic">{ACT_ICON[last.act] ?? '•'}</span><span>{last.label}</span></div>}
          {s.say && <div className="say">“{s.say.length > 220 ? '…' + s.say.slice(-219) : s.say}”</div>}
        </div>
      )}
      {s.status === 'running' && !last && !s.say && <div className="now faint">Getting started…</div>}
      {s.status === 'running' && (s.idleSec ?? 0) > 60 && <div style={{ color: 'var(--warn)', fontSize: 12.5, marginTop: 6 }}>Quiet for {s.idleSec}s</div>}

      {s.status !== 'pending' && s.status !== 'running' && sum && <p className={`rsum ${open ? 'full' : 'clamp'}`}>{open ? plainText(s.summary) : sum}</p>}
      {s.mode === 'write' && s.status === 'done' && s.changed === false && <span className="pill warn warnline" title="The agent said it was done but no file changed">Changed no files</span>}

      {open && s.activity.length > 0 && (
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
