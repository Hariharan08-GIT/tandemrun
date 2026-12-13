import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataDir } from './config.ts';

export interface SlotState {
  slotId: string;
  cooldownUntil: number; // epoch ms; 0 = healthy
  fails: number;         // consecutive failures (drives exponential backoff)
  reason: string;        // '', 'quota', 'login'
  lastUsed: number;
  uses: number;
}

export interface RunRow {
  id: string; task: string; repo: string; branch: string; worktree: string;
  status: 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
  ok: number | null; startedAt: number; finishedAt: number | null;
}
export interface StepRow {
  runId: string; id: string; round: number; agent: string; slot: string | null; mode: string;
  goal: string; status: string; summary: string; startedAt: number | null; endedAt: number | null;
}
export interface EventRow { t: number; kind: string; data: any }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs(
  id TEXT PRIMARY KEY, task TEXT, repo TEXT, branch TEXT, worktree TEXT,
  status TEXT, ok INTEGER, started_at INTEGER, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS steps(
  run_id TEXT, id TEXT, round INTEGER, agent TEXT, slot TEXT, mode TEXT, goal TEXT,
  status TEXT, summary TEXT, started_at INTEGER, ended_at INTEGER, PRIMARY KEY(run_id, id));
CREATE TABLE IF NOT EXISTS events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, t INTEGER, kind TEXT, data TEXT);
CREATE INDEX IF NOT EXISTS events_run ON events(run_id, seq);
CREATE TABLE IF NOT EXISTS slots(
  slot_id TEXT PRIMARY KEY, cooldown_until INTEGER, fails INTEGER, reason TEXT, last_used INTEGER, uses INTEGER);
`;

/** All durable state lives in one local SQLite file (or :memory: in tests). */
export class Store {
  readonly db: DatabaseSync;

  constructor(path: string = join(dataDir(), 'foundry.db')) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    this.db.exec(SCHEMA);
    // A run still marked 'running' when we start was killed mid-flight.
    this.db.prepare(`UPDATE runs SET status='interrupted', finished_at=? WHERE status='running'`).run(Date.now());
  }

  close() { this.db.close(); }

  // ---- runs
  createRun(r: Pick<RunRow, 'id' | 'task' | 'repo' | 'branch' | 'worktree'>) {
    this.db.prepare(`INSERT INTO runs(id,task,repo,branch,worktree,status,started_at) VALUES(?,?,?,?,?, 'running', ?)`)
      .run(r.id, r.task, r.repo, r.branch, r.worktree, Date.now());
  }
  finishRun(id: string, status: RunRow['status'], ok: boolean) {
    this.db.prepare(`UPDATE runs SET status=?, ok=?, finished_at=? WHERE id=?`).run(status, ok ? 1 : 0, Date.now(), id);
  }
  listRuns(limit = 20): RunRow[] {
    return this.db.prepare(`SELECT id,task,repo,branch,worktree,status,ok,started_at AS startedAt,finished_at AS finishedAt
      FROM runs ORDER BY started_at DESC LIMIT ?`).all(limit) as unknown as RunRow[];
  }
  getRun(idOrPrefix: string): RunRow | undefined {
    return this.db.prepare(`SELECT id,task,repo,branch,worktree,status,ok,started_at AS startedAt,finished_at AS finishedAt
      FROM runs WHERE id LIKE ? ORDER BY started_at DESC LIMIT 1`).get(idOrPrefix + '%') as unknown as RunRow | undefined;
  }

  // ---- steps
  upsertStep(s: Omit<StepRow, 'summary' | 'startedAt' | 'endedAt'> & Partial<Pick<StepRow, 'summary' | 'startedAt' | 'endedAt'>>) {
    this.db.prepare(`INSERT INTO steps(run_id,id,round,agent,slot,mode,goal,status,summary,started_at,ended_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(run_id,id) DO UPDATE SET slot=excluded.slot, status=excluded.status, summary=excluded.summary,
        started_at=COALESCE(excluded.started_at, steps.started_at), ended_at=excluded.ended_at`)
      .run(s.runId, s.id, s.round, s.agent, s.slot ?? null, s.mode, s.goal, s.status, s.summary ?? '', s.startedAt ?? null, s.endedAt ?? null);
  }
  listSteps(runId: string): StepRow[] {
    return this.db.prepare(`SELECT run_id AS runId,id,round,agent,slot,mode,goal,status,summary,started_at AS startedAt,ended_at AS endedAt
      FROM steps WHERE run_id=? ORDER BY round, rowid`).all(runId) as unknown as StepRow[];
  }

  // ---- events (the stream a browser UI will subscribe to)
  addEvent(runId: string, kind: string, data: unknown): number {
    const r = this.db.prepare(`INSERT INTO events(run_id,t,kind,data) VALUES(?,?,?,?)`).run(runId, Date.now(), kind, JSON.stringify(data));
    return Number(r.lastInsertRowid);
  }
  listEvents(runId: string, afterSeq = 0): (EventRow & { seq: number })[] {
    return (this.db.prepare(`SELECT seq,t,kind,data FROM events WHERE run_id=? AND seq>? ORDER BY seq`).all(runId, afterSeq) as any[])
      .map((r) => ({ seq: r.seq, t: r.t, kind: r.kind, data: JSON.parse(r.data) }));
  }

  // ---- slot health (persists across runs so a cooling account stays cooling)
  getSlot(slotId: string): SlotState | undefined {
    return this.db.prepare(`SELECT slot_id AS slotId,cooldown_until AS cooldownUntil,fails,reason,last_used AS lastUsed,uses
      FROM slots WHERE slot_id=?`).get(slotId) as unknown as SlotState | undefined;
  }
  putSlot(s: SlotState) {
    this.db.prepare(`INSERT INTO slots(slot_id,cooldown_until,fails,reason,last_used,uses) VALUES(?,?,?,?,?,?)
      ON CONFLICT(slot_id) DO UPDATE SET cooldown_until=excluded.cooldown_until, fails=excluded.fails,
        reason=excluded.reason, last_used=excluded.last_used, uses=excluded.uses`)
      .run(s.slotId, s.cooldownUntil, s.fails, s.reason, s.lastUsed, s.uses);
  }
  allSlots(): SlotState[] {
    return this.db.prepare(`SELECT slot_id AS slotId,cooldown_until AS cooldownUntil,fails,reason,last_used AS lastUsed,uses FROM slots`).all() as unknown as SlotState[];
  }
}
