import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadRegistry, withAgents } from './registry.ts';
import { benchmarksFor, scoreNormalized, writeFiles, type BenchTask } from './benchmarks.ts';
import { agentSettings, dataDir, type TandemrunConfig } from './config.ts';
import { WRITE_RULES } from './prompts.ts';
import { PoolExhausted, SlotPool, type Outcome } from './pool.ts';
import { killAgents, runAgent } from './runner.ts';
import type { Store } from './store.ts';
import type { Adapter, AgentId, RunResult, Slot } from './types.ts';

export interface CalibrationOutcome {
  agent: AgentId; taskId: string; skill: string; status: 'ok' | 'error'; score: number; durationMs: number; detail: string; slot: string;
}
export interface CalibrationProgress {
  runId: string; mode: 'quick' | 'full'; total: number; done: number;
  running: { agent: AgentId; taskId: string }[];
  outcomes: CalibrationOutcome[];
  finished: boolean; cancelled: boolean;
}
export interface CalibrationDeps {
  adapters?: Record<AgentId, Adapter>;
  slots: Partial<Record<AgentId, Slot[]>>;
  store: Store;
  pool?: SlotPool;
  onProgress?: (p: CalibrationProgress) => void;
  signal?: AbortSignal;
  /** Per-task wall-clock limit. */
  taskTimeoutMs?: number;
}

/**
 * Measure each agent on the benchmark tasks, in throw-away folders, with the same sandboxed
 * adapters as real runs. Results are scored by the kernel (hidden tests / known answers).
 * The agent's configured model + effort are used and recorded, so scores say what was measured.
 */
export async function runCalibration(cfgIn: TandemrunConfig, opts: { mode: 'quick' | 'full'; agents?: AgentId[] }, deps: CalibrationDeps): Promise<CalibrationProgress> {
  const adaptersMap = deps.adapters ?? loadRegistry().adapters;
  const cfg = withAgents(cfgIn, adaptersMap);
  const pool = deps.pool ?? new SlotPool(deps.slots, deps.store);
  const tasks = benchmarksFor(opts.mode);
  const agents = (opts.agents ?? (Object.keys(deps.slots) as AgentId[])).filter((a) => (deps.slots[a]?.length ?? 0) > 0);
  const runId = 'cal-' + new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6);
  const root = join(dataDir(), 'calibration', runId);
  const taskTimeout = deps.taskTimeoutMs ?? 4 * 60_000;
  // An agent that cannot be run read-only is only measured on tasks that edit files.
  const tasksFor = (a: AgentId) => tasks.filter((t) => t.mode === 'write' || adaptersMap[a]?.meta.canRead !== false);
  const prog: CalibrationProgress = { runId, mode: opts.mode, total: agents.reduce((n, a) => n + tasksFor(a).length, 0), done: 0, running: [], outcomes: [], finished: false, cancelled: false };
  const push = () => deps.onProgress?.(structuredClone(prog));
  deps.signal?.addEventListener('abort', () => killAgents(runId), { once: true });
  push();

  const runOne = async (agent: AgentId, task: BenchTask): Promise<CalibrationOutcome> => {
    const base = { agent, taskId: task.id, skill: task.skill } as const;
    const dir = join(root, `${agent}-${task.id}`);
    const pristine = join(root, `${agent}-${task.id}-pristine`);
    mkdirSync(dir, { recursive: true }); writeFiles(dir, task.files);
    if (task.mode === 'write') { mkdirSync(pristine, { recursive: true }); cpSync(dir, pristine, { recursive: true }); }

    const settings = agentSettings(cfg, agent);
    const adapter = adaptersMap[agent];
    if (!adapter) return { ...base, status: 'error', score: 0, durationMs: 0, detail: `unknown agent "${agent}"`, slot: '' };
    let result: RunResult | null = null; let slotId = ''; let err = '';
    for (let i = 0; i < (deps.slots[agent]?.length ?? 0) + 1; i++) {
      let lease;
      try { lease = await pool.acquire(agent, 120_000); } catch (e) { err = e instanceof PoolExhausted ? e.message : String((e as Error).message); break; }
      slotId = lease.slot.id;
      result = await runAgent(adapter, lease.slot, {
        prompt: task.mode === 'write' ? `${task.prompt}\n\n${WRITE_RULES}` : task.prompt, cwd: dir, mode: task.mode, tag: runId, timeoutMs: taskTimeout, stallMs: Math.min(taskTimeout, 2 * 60_000),
        model: settings.model || undefined, effort: settings.effort || undefined,
      });
      const login = result.events.some((e) => e.type === 'error' && /needs login/.test(e.message));
      const outcome: Outcome = result.ok ? 'ok' : result.rateLimited ? 'quota' : login ? 'login' : 'error';
      pool.release(lease, outcome);
      if (outcome === 'quota' || outcome === 'login') { err = outcome === 'quota' ? 'out of quota' : 'needs login'; result = null; continue; }
      break;
    }
    if (!result?.ok) {
      const why = result ? (result.events.find((e) => e.type === 'error') as { message: string } | undefined)?.message ?? 'agent failed' : err || 'agent failed';
      return { ...base, status: 'error', score: 0, durationMs: result?.durationMs ?? 0, detail: why, slot: slotId };
    }
    const s = await scoreNormalized(task, dir, result.text, task.mode === 'write' ? pristine : undefined);
    store(result, agent, slotId, task, s.score, s.detail);
    return { ...base, status: 'ok', score: s.score, durationMs: result.durationMs, detail: s.detail, slot: slotId };
  };

  const store = (result: RunResult, agent: AgentId, slot: string, task: BenchTask, score: number, detail: string) =>
    deps.store.addCalibration({
      runId, at: Date.now(), agent, slot, taskId: task.id, skill: task.skill, status: 'ok', score, durationMs: result.durationMs,
      tokens: result.usage.inputTokens + result.usage.outputTokens, model: agentSettings(cfg, agent).model, effort: agentSettings(cfg, agent).effort, detail,
    });

  try {
    await Promise.all(agents.map(async (agent) => {
      for (const task of tasksFor(agent)) {
        if (deps.signal?.aborted) { prog.cancelled = true; return; }
        prog.running.push({ agent, taskId: task.id }); push();
        let out: CalibrationOutcome;
        try { out = await runOne(agent, task); }
        catch (e) { out = { agent, taskId: task.id, skill: task.skill, status: 'error', score: 0, durationMs: 0, detail: (e as Error).message, slot: '' }; }
        if (out.status === 'error' && !deps.signal?.aborted)
          deps.store.addCalibration({ runId, at: Date.now(), agent, slot: out.slot, taskId: task.id, skill: task.skill, status: 'error', score: 0, durationMs: out.durationMs, tokens: 0, model: agentSettings(cfg, agent).model, effort: agentSettings(cfg, agent).effort, detail: out.detail });
        prog.running = prog.running.filter((r) => !(r.agent === agent && r.taskId === task.id));
        prog.outcomes.push(out); prog.done++; push();
      }
    }));
  } finally {
    prog.finished = true; prog.cancelled = prog.cancelled || !!deps.signal?.aborted; push();
    try { rmSync(root, { recursive: true, force: true }); } catch { /* temp folders: best effort */ }
  }
  return prog;
}
