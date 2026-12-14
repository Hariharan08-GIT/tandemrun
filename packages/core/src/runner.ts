import { spawn } from 'node:child_process';
import type { Adapter, AgentEvent, RunOpts, RunResult, Slot } from './types.ts';

const live = new Map<number, string>();
let hooked = false;
/** Kill every agent process group we started. Safe to call repeatedly. */
export function killAllAgents(): void {
  for (const pid of live.keys()) { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } }
  live.clear();
}
/** Kill only the agents started with this tag (one run). */
export function killAgents(tag: string): void {
  for (const [pid, t] of live) if (t === tag) { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } live.delete(pid); }
}
function hookExit() {
  if (hooked) return;
  hooked = true;
  process.on('exit', killAllAgents); // no orphaned agents if tandemrun itself dies or is Ctrl-C'd
}

/**
 * Spawns an agent, streams its stdout through the adapter parser, and enforces
 * the kernel's hard limits. The head agent can never override these.
 */
export async function runAgent(
  adapter: Adapter,
  slot: Slot,
  opts: RunOpts,
  onEvent?: (e: AgentEvent) => void,
): Promise<RunResult> {
  hookExit();
  const c = adapter.build(slot, opts);
  const start = Date.now();
  const events: AgentEvent[] = [];
  let text = '';
  let finalText: string | undefined;
  let ok = false;
  let rateLimited = false;
  const usage = { inputTokens: 0, outputTokens: 0, costUsd: undefined as number | undefined };

  const emit = (e: AgentEvent) => {
    events.push(e);
    if (e.type === 'text') text += e.text;
    if (e.type === 'usage') {
      usage.inputTokens += e.inputTokens;
      usage.outputTokens += e.outputTokens;
      if (e.costUsd != null) usage.costUsd = (usage.costUsd ?? 0) + e.costUsd;
    }
    if (e.type === 'rate_limit') rateLimited = true;
    if (e.type === 'done') { ok = e.ok; if (e.text) finalText = e.text; }
    onEvent?.(e);
  };

  return new Promise<RunResult>((resolve) => {
    const child = spawn(c.cmd, c.args, {
      cwd: opts.cwd,
      env: { ...process.env, ...c.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true, // own process group so a kill takes down children too
    });
    let timedOut = false;
    let stalled = false;
    let stderr = '';
    if (child.pid) live.set(child.pid, opts.tag ?? '');
    let buf = '';

    const killTree = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ } };
    const timer = setTimeout(() => { timedOut = true; killTree(); }, opts.timeoutMs);
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => {
      opts.onActivity?.();
      if (!opts.stallMs) return;
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => { stalled = true; killTree(); }, opts.stallMs);
    };
    bump();

    child.stdin.on('error', () => {});
    if (c.stdin != null) child.stdin.write(c.stdin);
    child.stdin.end();

    const flushLine = (line: string) => { if (line.trim()) for (const e of adapter.parse(line, { cwd: opts.cwd })) emit(e); };
    child.stdout.on('data', (d: Buffer) => {
      bump();
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) { flushLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d: Buffer) => { bump(); stderr = (stderr + d.toString('utf8')).slice(-4000); });

    child.on('error', (err) => { emit({ type: 'error', message: `spawn failed: ${err.message}` }); });
    child.on('close', (code) => {
      clearTimeout(timer); clearTimeout(stallTimer);
      if (child.pid) live.delete(child.pid);
      flushLine(buf);
      if (stalled) emit({ type: 'error', message: `stalled: no output for ${opts.stallMs}ms` });
      if (timedOut) emit({ type: 'error', message: `timed out after ${opts.timeoutMs}ms` });
      // Plain-text agents have no "done" event: exit code 0 is success; a non-zero exit that looks like quota is a rate limit.
      if (adapter.okOnExit) {
        if (code === 0) ok = true;
        else if (/rate.?limit|quota|resource.?exhausted|\b429\b|too many requests|usage limit/i.test(stderr)) rateLimited = true;
      }
      resolve({
        ok: ok && !timedOut && !stalled && code === 0,
        text: (finalText ?? text).trim(),
        events,
        durationMs: Date.now() - start,
        timedOut,
        stalled,
        exitCode: code,
        stderrTail: stderr,
        usage,
        rateLimited,
      });
    });
  });
}
