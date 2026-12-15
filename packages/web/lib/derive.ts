// Pure logic: turns the run's event stream into what the screen shows. No React, no imports (unit-testable in node).

export type AgentId = string;
export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface RunEvt { seq?: number; t?: number; kind: string; [k: string]: any }

export interface StepView {
  id: string; agent: AgentId; mode: 'read' | 'write'; goal: string; needs: string[];
  status: StepStatus; slot?: string; summary: string; durationMs?: number; startedAt?: number; idleSec?: number; round: number;
  /** Write steps: false = the agent reported success but no file changed. */
  changed?: boolean;
  /** What the agent did (tool calls), oldest first; the last ~60 are kept. */
  activity: ActivityItem[];
  /** The agent's latest narration (clipped). */
  say?: string;
  /** Everything the agent did and said, in order: actions, whole messages, tool output, edits and thoughts. Capped. */
  feed: FeedItem[];
}
export interface FeedItem { t: number; kind: 'act' | 'say' | 'result' | 'change' | 'thought'; text: string; act?: string; ok?: boolean }
export type Verbosity = 'quiet' | 'normal' | 'detailed' | 'full';
export const VERBOSITY_LEVELS: { id: Verbosity; label: string; hint: string }[] = [
  { id: 'quiet', label: 'Quiet', hint: 'The plan, who is working, and the result' },
  { id: 'normal', label: 'Normal', hint: 'Plus every action: reading, editing, running' },
  { id: 'detailed', label: 'Detailed', hint: 'Plus what each agent says and every step’s full answer' },
  { id: 'full', label: 'Everything', hint: 'Plus command output, file edits and the agents’ thoughts' },
];
const RANK: Record<Verbosity, number> = { quiet: 0, normal: 1, detailed: 2, full: 3 };
/** True when `level` shows at least what `needs` shows. */
export const shows = (level: Verbosity, needs: Verbosity) => RANK[level] >= RANK[needs];
const MAX_FEED = 400;
export interface ActivityItem { t: number; act: string; label: string }
export interface RunState {
  phase: 'starting' | 'setup' | 'planning' | 'awaiting_approval' | 'running' | 'verifying' | 'deciding' | 'finished';
  head?: AgentId;
  planNote?: string;
  planSource?: 'head' | 'fallback';
  steps: StepView[];
  log: { t: number; text: string; tone: 'info' | 'good' | 'bad' }[];
  verify?: { ok: boolean; cmd: string; output: string };
  setup?: { ok: boolean; cmd: string };
  finished?: { ok: boolean; reason: string; cancelled: boolean };
  waiting: string[];
  failovers: number;
  /** What the head is doing while it plans or decides (it is not a plan step). */
  headNow?: { agent: AgentId; label: string };
}

export const AGENT_LABEL: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'AGY' };
export type Labels = Record<string, string>;
/** Display name: the plugin's own label, else a built-in name, else the id capitalised. */
export const agentLabel = (id: string, labels?: Labels): string => labels?.[id] ?? AGENT_LABEL[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
const BUILTIN_COLOR: Record<string, string> = { claude: 'var(--claude)', codex: 'var(--codex)', agy: 'var(--agy)' };
/** Built-ins keep their brand colours; custom agents get a stable colour derived from their id. */
export function agentColor(id: string): string {
  if (BUILTIN_COLOR[id]) return BUILTIN_COLOR[id]!;
  let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 65% 68%)`;
}

export function derive(events: RunEvt[], labels?: Labels): RunState {
  const st: RunState = { phase: 'starting', steps: [], log: [], waiting: [], failovers: 0 };
  const byId = new Map<string, StepView>();
  const log = (e: RunEvt, text: string, tone: 'info' | 'good' | 'bad' = 'info') => st.log.push({ t: e.t ?? 0, text, tone });
  let round = 0;
  for (const e of events) {
    switch (e.kind) {
      case 'run_started': log(e, 'Run started'); break;
      case 'setup': st.setup = { ok: e.ok, cmd: e.cmd }; log(e, e.ok ? 'Dependencies installed' : 'Dependency install failed (continuing)', e.ok ? 'good' : 'bad'); st.phase = 'planning'; break;
      case 'planning': st.phase = 'planning'; st.head = e.head; log(e, `${agentLabel(e.head, labels)} is planning the work`); break;
      case 'plan':
        st.headNow = undefined;
        st.planNote = e.note; st.planSource = e.source;
        for (const s of e.steps ?? []) addStep(s, 0);
        st.phase = 'running';
        log(e, `Plan ready: ${(e.steps ?? []).length} steps${e.source === 'fallback' ? ' (default plan)' : ''}`);
        break;
      case 'awaiting_approval': st.phase = 'awaiting_approval'; log(e, 'Waiting for your OK'); break;
      case 'cancelled': st.phase = 'finished'; st.finished = { ok: false, reason: e.reason ?? 'cancelled', cancelled: true }; log(e, `Stopped: ${e.reason ?? 'cancelled'}`, 'bad'); break;
      case 'step_waiting': { const s = byId.get(e.id); if (s && !st.waiting.includes(e.id)) st.waiting.push(e.id); break; }
      case 'step_started': {
        const s = byId.get(e.id);
        if (s) { s.status = 'running'; s.slot = e.slot; s.startedAt = e.t; s.idleSec = 0; }
        st.waiting = st.waiting.filter((x) => x !== e.id); st.phase = 'running';
        log(e, `${agentLabel(e.agent, labels)} started ${e.id}${s ? `: ${short(s.goal)}` : ''}`);
        break;
      }
      case 'step_failover': st.failovers++; log(e, `${e.id}: ${e.from} ${e.reason}; switching account`, 'bad'); break;
      case 'step_activity': {
        const s = byId.get(e.id);
        if (s) { s.activity.push({ t: e.t ?? 0, act: e.act, label: e.label }); if (s.activity.length > 60) s.activity.shift(); pushFeed(s, { t: e.t ?? 0, kind: 'act', text: e.label, act: e.act }); }
        else st.headNow = { agent: e.agent, label: e.label };
        break;
      }
      case 'step_message': { const s = byId.get(e.id); if (s) pushFeed(s, { t: e.t ?? 0, kind: 'say', text: String(e.text ?? '') }); break; }
      case 'step_detail': { const s = byId.get(e.id); if (s) pushFeed(s, { t: e.t ?? 0, kind: e.detail === 'change' ? 'change' : e.detail === 'thought' ? 'thought' : 'result', text: String(e.text ?? ''), ...(typeof e.ok === 'boolean' ? { ok: e.ok } : {}) }); break; }
      case 'step_say': { const s = byId.get(e.id); if (s) s.say = e.text; break; }
      case 'step_heartbeat': { const s = byId.get(e.id); if (s) s.idleSec = e.idleSec; break; }
      case 'step_finished': {
        const s = byId.get(e.id);
        if (s) { s.status = e.status; s.summary = e.summary; s.durationMs = e.durationMs; if (typeof e.changed === 'boolean') s.changed = e.changed; }
        log(e, `${e.id} ${e.ok ? 'done' : e.status}`, e.ok ? 'good' : 'bad');
        break;
      }
      case 'verify': st.verify = { ok: e.ok, cmd: e.cmd, output: e.output }; st.phase = 'running'; log(e, e.ok ? 'Tests passed' : 'Tests failed', e.ok ? 'good' : 'bad'); break;
      case 'deciding': st.phase = 'deciding'; round = (e.round ?? 0) + 1; log(e, 'Deciding what to do next'); break;
      case 'decision':
        st.headNow = undefined;
        log(e, e.action === 'done' ? 'Finished: everything checks out' : e.action === 'add_steps' ? `Adding follow-up steps: ${e.reason}` : `Giving up: ${e.reason}`, e.action === 'done' ? 'good' : e.action === 'add_steps' ? 'info' : 'bad');
        break;
      case 'merged': log(e, `Merged into your project (${e.into})`, 'good'); break;
      case 'merge_skipped': log(e, `Not merged automatically: ${e.reason}`, 'bad'); break;
      case 'run_finished': st.phase = 'finished'; st.finished = { ok: e.ok, reason: e.reason, cancelled: st.finished?.cancelled ?? false }; break;
    }
    // steps added by a later round show up through the next 'plan'-less path: derive them from step_started when unknown
    if (e.kind === 'step_started' && !byId.has(e.id)) addStep({ id: e.id, agent: e.agent, mode: e.mode, goal: '', needs: [] }, round);
  }
  // A step that was never started in a finished run is shown as skipped.
  if (st.phase === 'finished') for (const s of st.steps) if (s.status === 'pending' || s.status === 'running') s.status = 'skipped';
  return st;

  function addStep(s: { id: string; agent: AgentId; mode: 'read' | 'write'; goal: string; needs?: string[] }, r: number) {
    if (byId.has(s.id)) return;
    const v: StepView = { id: s.id, agent: s.agent, mode: s.mode, goal: s.goal, needs: s.needs ?? [], status: 'pending', summary: '', round: r, activity: [], feed: [] };
    byId.set(s.id, v); st.steps.push(v);
  }
}

function pushFeed(s: StepView, item: FeedItem) { s.feed.push(item); if (s.feed.length > MAX_FEED) s.feed.shift(); }
const short = (s: string) => (s.length > 70 ? s.slice(0, 67) + '…' : s);

/** "Codex is looking into …" — the one plain-English line shown at the top of a run. */
export function statusLine(st: RunState, labels?: Labels): string {
  const head = agentLabel(st.head ?? 'claude', labels);
  switch (st.phase) {
    case 'starting': return 'Getting things ready…';
    case 'setup': return 'Installing dependencies…';
    case 'planning': return st.setup && !st.steps.length && !st.head ? 'Installing dependencies…' : `${head} is planning the work…${st.headNow ? ` (${st.headNow.label.toLowerCase()})` : ''}`;
    case 'awaiting_approval': return 'The plan is ready. Waiting for your OK.';
    case 'deciding': return `${head} is deciding what to do next…${st.headNow ? ` (${st.headNow.label.toLowerCase()})` : ''}`;
    case 'finished': return st.finished?.cancelled ? 'Stopped.' : st.finished?.ok ? 'All done — ready for your review.' : 'Finished, but this needs your attention.';
    default: {
      const running = st.steps.filter((s) => s.status === 'running');
      if (!running.length) return st.verify === undefined && st.steps.some((s) => s.mode === 'write' && s.status === 'done') ? 'Checking the work…' : 'Working…';
      return running.map((s) => { const now = s.activity[s.activity.length - 1]; return `${agentLabel(s.agent, labels)} is ${s.mode === 'write' ? 'writing code' : 'looking into it'}${now ? ` (${now.label.charAt(0).toLowerCase()}${now.label.slice(1)})` : ''}`; }).join(' · ');
    }
  }
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export interface DiffFile { path: string; added: number; removed: number; lines: { kind: 'add' | 'del' | 'ctx' | 'hunk'; text: string }[] }

/** Parse a unified `git diff` into files with per-line kinds (for the diff viewer). */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let cur: DiffFile | null = null; let inHunk = false;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(raw);
      cur = { path: m?.[2] ?? raw.slice(11), added: 0, removed: 0, lines: [] }; files.push(cur); inHunk = false; continue;
    }
    if (!cur) continue;
    if (raw.startsWith('@@')) { inHunk = true; cur.lines.push({ kind: 'hunk', text: raw }); continue; }
    if (!inHunk) continue; // skip index/---/+++ headers
    if (raw.startsWith('+')) { cur.added++; cur.lines.push({ kind: 'add', text: raw.slice(1) }); }
    else if (raw.startsWith('-')) { cur.removed++; cur.lines.push({ kind: 'del', text: raw.slice(1) }); }
    else if (raw.startsWith('\\')) continue;
    else cur.lines.push({ kind: 'ctx', text: raw.slice(1) });
  }
  return files;
}

/**
 * Agent replies are markdown written for a terminal. For a compact card: turn [text](file:///…) links into their text,
 * drop Tandemrun's internal worktree paths, strip emphasis/backtick marks and collapse whitespace.
 */
export function plainText(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\S*\.tandemrun\/worktrees\/[\w-]+\/?/g, '')
    .replace(/\*\*|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface AgentState {
  agent: AgentId;
  /** working = a step is running now; waiting = has steps queued; done = all its steps finished; failed = one of them failed. */
  state: 'working' | 'waiting' | 'done' | 'failed';
  /** What it is doing right now (the latest activity of a running step). */
  now?: string;
  done: number; total: number;
}

/** One entry per agent that has steps, in plan order. */
export function agentStates(st: RunState): AgentState[] {
  const order = [...new Set(st.steps.map((s) => s.agent))];
  return order.map((agent) => {
    const mine = st.steps.filter((s) => s.agent === agent);
    const running = mine.find((s) => s.status === 'running');
    const done = mine.filter((s) => s.status === 'done').length;
    const state: AgentState['state'] = running ? 'working' : mine.some((s) => s.status === 'failed') ? 'failed'
      : mine.every((s) => s.status === 'done' || s.status === 'skipped') ? 'done' : 'waiting';
    return { agent, state, now: running?.activity[running.activity.length - 1]?.label, done, total: mine.length };
  });
}

/** Like plainText, but keeps line breaks and list structure (for an agent's whole message). */
export function messageText(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\S*\.tandemrun\/worktrees\/[\w-]+\/?/g, '')
    .replace(/\*\*|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
