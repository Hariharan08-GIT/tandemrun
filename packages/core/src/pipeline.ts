import { execFile } from 'node:child_process';
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { adapters as realAdapters } from './adapters/index.ts';
import { dataDir, type FoundryConfig } from './config.ts';
import { runAgent } from './runner.ts';
import type { Adapter, AgentEvent, AgentId, AccessMode, RunResult, Slot } from './types.ts';
import { changedFiles, commitAll, createWorktree, diffAgainstBase, type Worktree } from './worktree.ts';

const execFileP = promisify(execFile);

export interface StageReport {
  name: 'research' | 'build' | 'verify' | 'review';
  agent: AgentId | 'kernel';
  slot?: string;
  ok: boolean;
  summary: string;
  durationMs: number;
  attempts?: string[]; // slots tried, in order (failover trail)
}

export interface RunReport {
  id: string;
  task: string;
  branch: string;
  worktree: string;
  stages: StageReport[];
  changedFiles: string[];
  ok: boolean;
  runDir: string;
}

export interface PipelineDeps {
  adapters?: Record<AgentId, Adapter>;
  /** Slots available per agent (from detectAll or a test double). */
  slots: Partial<Record<AgentId, Slot[]>>;
  log?: (line: string) => void;
}

const newId = () => new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '\n…[truncated]' : s);

/** Phase 0 failover: if a slot is rate-limited or logged out, try the next slot of the same agent. */
async function runWithFailover(
  agent: AgentId, deps: PipelineDeps, prompt: string, cwd: string, mode: AccessMode, timeoutMs: number,
  onEvent: (e: AgentEvent) => void,
): Promise<{ result: RunResult; slot: Slot; attempts: string[] }> {
  const adapter = (deps.adapters ?? realAdapters)[agent];
  const slots = deps.slots[agent] ?? [];
  if (!slots.length) throw new Error(`no usable slots for agent "${agent}"`);
  const attempts: string[] = [];
  let last: { result: RunResult; slot: Slot } | undefined;
  for (const slot of slots) {
    attempts.push(slot.id);
    const result = await runAgent(adapter, slot, { prompt, cwd, mode, timeoutMs }, onEvent);
    last = { result, slot };
    const loginIssue = result.events.some((e) => e.type === 'error' && /needs login/.test(e.message));
    if (result.ok || result.timedOut || !(result.rateLimited || loginIssue)) break;
    deps.log?.(`  ${slot.id} unavailable (${result.rateLimited ? 'quota' : 'login'}), trying next slot…`);
  }
  return { ...last!, attempts };
}

/** Detects the project's test command; the kernel (not an LLM) runs it. */
async function runTests(cwd: string, cmd: string | undefined, timeoutMs: number): Promise<{ ok: boolean; out: string } | null> {
  if (!cmd) return null;
  try {
    const { stdout, stderr } = await execFileP('sh', ['-c', cmd], { cwd, timeout: timeoutMs, maxBuffer: 4_000_000 });
    return { ok: true, out: clip(stdout + stderr, 3000) };
  } catch (e: any) {
    return { ok: false, out: clip(String(e.stdout ?? '') + String(e.stderr ?? e.message), 3000) };
  }
}

export interface RunOptions { task: string; repoDir: string; testCmd?: string }

export async function runPipeline(cfg: FoundryConfig, opts: RunOptions, deps: PipelineDeps): Promise<RunReport> {
  const log = deps.log ?? (() => {});
  const id = newId();
  const runDir = join(dataDir(), 'runs', id);
  mkdirSync(runDir, { recursive: true });
  const trace = (e: object) => appendFileSync(join(runDir, 'events.jsonl'), JSON.stringify({ t: Date.now(), ...e }) + '\n');
  const wt: Worktree = createWorktree(opts.repoDir, id);
  log(`run ${id}  branch ${wt.branch}`);
  const timeoutMs = cfg.stageTimeoutMin * 60_000;
  const stages: StageReport[] = [];
  const stage = async (
    name: StageReport['name'], agent: AgentId, mode: AccessMode, prompt: string,
  ): Promise<StageReport & { text: string }> => {
    log(`▶ ${name} → ${agent}${mode === 'write' ? ' (can edit files in worktree)' : ''}`);
    try {
      const { result, slot, attempts } = await runWithFailover(agent, deps, prompt, wt.path, mode, timeoutMs,
        (e) => trace({ stage: name, agent, ...e }));
      const err = result.events.find((e) => e.type === 'error') as { message: string } | undefined;
      const s = {
        name, agent, slot: slot.id, ok: result.ok, durationMs: result.durationMs, attempts,
        summary: result.ok ? clip(result.text, 1200) : `failed: ${err?.message ?? result.stderrTail.slice(-300) ?? 'unknown'}`,
        text: result.text,
      };
      stages.push(s); log(`${s.ok ? '✔' : '✘'} ${name} (${(s.durationMs / 1000).toFixed(1)}s via ${slot.id})`);
      return s;
    } catch (e: any) {
      const s = { name, agent, ok: false, durationMs: 0, summary: `failed: ${e.message}`, text: '' };
      stages.push(s); log(`✘ ${name}: ${e.message}`);
      return s;
    }
  };

  const research = await stage('research', cfg.roles.research, 'read',
    `You are the research stage of a multi-agent pipeline. Do NOT modify any files.\n` +
    `Inspect this repository and the task below, then report in <=300 words: relevant files, approach, risks.\n\nTASK: ${opts.task}`);

  // A failed research stage is not fatal: build proceeds without notes.
  const build = await stage('build', cfg.roles.build, 'write',
    `You are the build stage of a multi-agent pipeline. Implement the task by editing files in the current directory. ` +
    `Make the smallest correct change. Do not touch files outside this directory. When done, summarise what you changed in <=100 words.\n\n` +
    `TASK: ${opts.task}\n\nRESEARCH NOTES:\n${research.ok ? clip(research.text, 3000) : '(research stage failed; proceed on your own)'}`);

  const files = changedFiles(wt);
  const tests = await runTests(wt.path, opts.testCmd, timeoutMs);
  if (tests) {
    stages.push({ name: 'verify', agent: 'kernel', ok: tests.ok, durationMs: 0, summary: clip(tests.out, 600) });
    log(`${tests.ok ? '✔' : '✘'} verify (kernel ran: ${opts.testCmd})`);
  }

  const diff = clip(diffAgainstBase(wt), 12000);
  const review = await stage('review', cfg.roles.review, 'read',
    `You are the review stage. Do NOT modify files. Review the diff against the task. ` +
    `First line must be exactly APPROVE or REQUEST_CHANGES, then <=120 words of reasons.\n\n` +
    `TASK: ${opts.task}\n\nTEST RESULT: ${tests ? (tests.ok ? 'passed' : 'FAILED\n' + tests.out) : 'not run'}\n\nDIFF:\n${diff || '(no changes)'}`);

  if (files.length) commitAll(wt, `foundry: ${opts.task.slice(0, 60)}`);
  const ok = build.ok && files.length > 0 && (tests?.ok ?? true) && review.ok && /^\s*APPROVE/i.test(review.text);
  const report: RunReport = { id, task: opts.task, branch: wt.branch, worktree: wt.path, stages, changedFiles: files, ok, runDir };
  writeFileSync(join(runDir, 'run.json'), JSON.stringify(report, null, 2));
  return report;
}
