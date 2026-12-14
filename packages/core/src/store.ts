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
  status: 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted' | 'merged' | 'discarded';
  ok: number | null; startedAt: number; finishedAt: number | null;
  base: string | null; testCmd: string | null; reason: string | null; pid: number | null;
}
export interface StepRow {
  runId: string; id: string; round: number; agent: string; slot: string | null; mode: string;
  goal: string; status: string; summary: string; startedAt: number | null; endedAt: number | null;
}
export interface CalibrationRow {
  runId: string; at: number; agent: string; slot: string; taskId: string; skill: string;
  status: 'ok' | 'error'; score: number; durationMs: number; tokens: number; model: string; effort: string; detail: string;
}
export interface SkillScore { score: number; /** tasks measured for this skill */ n: number; avgMs: number; /** individual results averaged in (more = steadier) */ samples: number }
export interface AgentScores {
  at: number; model: string; effort: string;
  skills: Record<string, SkillScore>;
  /** Tasks whose latest attempt errored (quota, login, crash) and so have no score. */
  errors: number;
  /** True when the agent's configured model/effort no longer matches what was measured. */
  stale: boolean;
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
CREATE TABLE IF NOT EXISTS calibration(
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, at INTEGER, agent TEXT, slot TEXT, task_id TEXT, skill TEXT,
  status TEXT, score REAL, duration_ms INTEGER, tokens INTEGER, model TEXT, effort TEXT, detail TEXT);
CREATE TABLE IF NOT EXISTS slots(
  slot_id TEXT PRIMARY KEY, cooldown_until INTEGER, fails INTEGER, reason TEXT, last_used INTEGER, uses INTEGER);
`;

/** All durable state lives in one local SQLite file (or :memory: in tests). */
export class Store {
  readonly db: DatabaseSync;

  constructor(path: string = join(dataDir(), 'tandemrun.db')) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    this.db.exec(SCHEMA);
    this.migrate();
    this.reapInterrupted();
  }

  /** Additive migrations for databases created by earlier phases. */
  private migrate() {
    const cols = (this.db.prepare('PRAGMA table_info(runs)').all() as { name: string }[]).map((c) => c.name);
    for (const [name, type] of [['base', 'TEXT'], ['test_cmd', 'TEXT'], ['reason', 'TEXT'], ['pid', 'INTEGER']] as const)
      if (!cols.includes(name)) this.db.exec(`ALTER TABLE runs ADD COLUMN ${name} ${type}`);
  }

  /**
   * A run still marked 'running' whose owning process is gone was killed mid-flight.
   * Runs owned by a live process (e.g. a CLI run in another terminal) are left alone.
   */
  reapInterrupted() {
    const rows = this.db.prepare(`SELECT id, pid FROM runs WHERE status='running'`).all() as { id: string; pid: number | null }[];
    for (const r of rows) {
      let alive = false;
      if (r.pid) { try { process.kill(r.pid, 0); alive = true; } catch (e: any) { alive = e?.code === 'EPERM'; } }
      if (!alive) this.db.prepare(`UPDATE runs SET status='interrupted', finished_at=? WHERE id=?`).run(Date.now(), r.id);
    }
  }

  close() { this.db.close(); }

  // ---- runs
  createRun(r: Pick<RunRow, 'id' | 'task' | 'repo' | 'branch' | 'worktree'> & { base?: string; testCmd?: string }) {
    this.db.prepare(`INSERT INTO runs(id,task,repo,branch,worktree,status,started_at,base,test_cmd,pid) VALUES(?,?,?,?,?, 'running', ?,?,?,?)`)
      .run(r.id, r.task, r.repo, r.branch, r.worktree, Date.now(), r.base ?? null, r.testCmd ?? null, process.pid);
  }
  finishRun(id: string, status: RunRow['status'], ok: boolean, reason = '') {
    this.db.prepare(`UPDATE runs SET status=?, ok=?, finished_at=?, reason=? WHERE id=?`).run(status, ok ? 1 : 0, Date.now(), reason, id);
  }
  setRunStatus(id: string, status: RunRow['status']) {
    this.db.prepare(`UPDATE runs SET status=? WHERE id=?`).run(status, id);
  }
  listRuns(limit = 20): RunRow[] {
    return this.db.prepare(`SELECT id,task,repo,branch,worktree,status,ok,started_at AS startedAt,finished_at AS finishedAt,base,test_cmd AS testCmd,reason,pid
      FROM runs ORDER BY started_at DESC LIMIT ?`).all(limit) as unknown as RunRow[];
  }
  getRun(idOrPrefix: string): RunRow | undefined {
    return this.db.prepare(`SELECT id,task,repo,branch,worktree,status,ok,started_at AS startedAt,finished_at AS finishedAt,base,test_cmd AS testCmd,reason,pid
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

  // ---- calibration results
  addCalibration(r: CalibrationRow) {
    this.db.prepare(`INSERT INTO calibration(run_id,at,agent,slot,task_id,skill,status,score,duration_ms,tokens,model,effort,detail) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(r.runId, r.at, r.agent, r.slot, r.taskId, r.skill, r.status, r.score, r.durationMs, r.tokens, r.model, r.effort, r.detail);
  }
  /**
   * Scores per agent and skill. Agents are noisy, so each task's score is the mean of its most recent
   * results (up to 3) that were measured with the same model/effort as the latest one; a single bad
   * (or lucky) run cannot swing routing on its own.
   */
  getScores(current: Record<string, { model: string; effort: string }> = {}): Record<string, AgentScores> {
    const rows = this.db.prepare(`SELECT id, run_id AS runId, at, agent, slot, task_id AS taskId, skill, status, score, duration_ms AS durationMs, tokens, model, effort, detail
      FROM calibration ORDER BY id DESC`).all() as unknown as (CalibrationRow & { id: number })[];
    const byTask = new Map<string, (CalibrationRow & { id: number })[]>();
    for (const r of rows) { const k = r.agent + '\u0000' + r.taskId; (byTask.get(k) ?? byTask.set(k, []).get(k)!).push(r); }
    const out: Record<string, AgentScores> = {};
    for (const list of byTask.values()) {
      const latest = list[0]!;
      const a = (out[latest.agent] ??= { at: 0, model: latest.model, effort: latest.effort, skills: {}, errors: 0, stale: false });
      if (latest.at >= a.at) { a.at = latest.at; a.model = latest.model; a.effort = latest.effort; }
      if (latest.status !== 'ok') { a.errors++; continue; }
      const same = list.filter((r) => r.status === 'ok' && r.model === latest.model && r.effort === latest.effort).slice(0, 3);
      const k = (a.skills[latest.skill] ??= { score: 0, n: 0, avgMs: 0, samples: 0 });
      k.score += same.reduce((x, r) => x + r.score, 0) / same.length;
      k.avgMs += same.reduce((x, r) => x + r.durationMs, 0) / same.length;
      k.n++; k.samples += same.length;
    }
    for (const [agent, a] of Object.entries(out)) {
      for (const k of Object.values(a.skills)) { k.score = k.score / k.n; k.avgMs = Math.round(k.avgMs / k.n); }
      const cur = current[agent];
      a.stale = !!cur && (cur.model !== a.model || cur.effort !== a.effort);
    }
    return out;
  }
  calibrationDetails(agent: string): CalibrationRow[] {
    return this.db.prepare(`SELECT run_id AS runId, at, agent, slot, task_id AS taskId, skill, status, score, duration_ms AS durationMs, tokens, model, effort, detail
      FROM calibration WHERE id IN (SELECT MAX(id) FROM calibration WHERE agent=? GROUP BY task_id) ORDER BY task_id`).all(agent) as unknown as CalibrationRow[];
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
