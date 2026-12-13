import type { Adapter, AgentEvent } from '../types.ts';
import { RATE_LIMIT_RE, safeArg, tryJson, which } from '../util.ts';

export const codex: Adapter = {
  id: 'codex',
  meta: { label: 'Codex', efforts: ['low', 'medium', 'high'], canRead: true, strengths: 'research, reading code, web search, analysis, comparing options. Weak at writing code.' },
  async detect() {
    return which('codex') ? [{ id: 'codex:1', label: 'Codex', prefix: ['codex'] }] : [];
  },
  build(slot, o) {
    const [cmd, ...pre] = slot.prefix;
    // The sandbox is enforced by codex itself; approval requests are auto-rejected in exec mode.
    const args = [...pre, 'exec', '--json', '--skip-git-repo-check', '-C', o.cwd,
      '--sandbox', o.mode === 'write' ? 'workspace-write' : 'read-only'];
    const model = safeArg(o.model), effort = safeArg(o.effort);
    if (model) args.push('--model', model);
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
    args.push('-'); // prompt on stdin
    return { cmd: cmd!, args, stdin: o.prompt };
  },
  parse(line) {
    const j = tryJson(line);
    if (!j) return [];
    const out: AgentEvent[] = [];
    switch (j.type) {
      case 'thread.started': out.push({ type: 'session', sessionId: j.thread_id }); break;
      case 'item.completed':
        if (j.item?.type === 'agent_message' && j.item.text) out.push({ type: 'text', text: j.item.text });
        break; // item type "error" here is a non-fatal warning (e.g. skills budget)
      case 'turn.completed': {
        const u = j.usage ?? {};
        out.push({ type: 'usage', inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0 });
        out.push({ type: 'done', ok: true });
        break;
      }
      case 'turn.failed': case 'error': {
        const msg = String(j.error?.message ?? j.message ?? 'codex error');
        if (RATE_LIMIT_RE.test(msg)) out.push({ type: 'rate_limit', detail: msg });
        out.push({ type: 'error', message: msg });
        out.push({ type: 'done', ok: false });
        break;
      }
    }
    return out;
  },
};
