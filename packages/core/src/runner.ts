import { spawn } from 'node:child_process';
import type { Adapter, AgentEvent, RunOpts, RunResult, Slot } from './types.ts';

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
    let stderr = '';
    let buf = '';

    const killTree = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ } };
    const timer = setTimeout(() => { timedOut = true; killTree(); }, opts.timeoutMs);

    child.stdin.on('error', () => {});
    if (c.stdin != null) child.stdin.write(c.stdin);
    child.stdin.end();

    const flushLine = (line: string) => { if (line.trim()) for (const e of adapter.parse(line)) emit(e); };
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) { flushLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString('utf8')).slice(-4000); });

    child.on('error', (err) => { emit({ type: 'error', message: `spawn failed: ${err.message}` }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      flushLine(buf);
      if (timedOut) emit({ type: 'error', message: `timed out after ${opts.timeoutMs}ms` });
      resolve({
        ok: ok && !timedOut && code === 0,
        text: (finalText ?? text).trim(),
        events,
        durationMs: Date.now() - start,
        timedOut,
        exitCode: code,
        stderrTail: stderr,
        usage,
        rateLimited,
      });
    });
  });
}
