import type { Adapter, AgentEvent } from '../types.ts';
import { RATE_LIMIT_RE, safeArg, tryJson, which } from '../util.ts';
import { describeTool, shortPath } from '../activity.ts';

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
  parse(line, ctx) {
    const j = tryJson(line);
    if (!j) return [];
    const out: AgentEvent[] = [];
    switch (j.type) {
      case 'thread.started': out.push({ type: 'session', sessionId: j.thread_id }); break;
      case 'item.started': {
        const it = j.item ?? {};
        if (it.type === 'command_execution') out.push({ type: 'activity', ...describeTool('Bash', { command: it.command }, ctx?.cwd) });
        else if (it.type === 'web_search') out.push({ type: 'activity', ...describeTool('WebSearch', { query: it.query }) });
        else if (it.type === 'reasoning') out.push({ type: 'activity', act: 'think', label: 'Thinking…' });
        break;
      }
      case 'item.completed':
        if (j.item?.type === 'agent_message' && j.item.text) out.push({ type: 'text', text: j.item.text });
        else if (j.item?.type === 'command_execution') {
          const o = String(j.item.aggregated_output ?? '');
          if (o.trim()) out.push({ type: 'detail', kind: 'result', text: o, ok: j.item.exit_code == null || j.item.exit_code === 0 });
          else if (j.item.exit_code != null && j.item.exit_code !== 0) out.push({ type: 'detail', kind: 'result', text: `exit code ${j.item.exit_code}`, ok: false });
        } else if (j.item?.type === 'reasoning' && typeof j.item.text === 'string' && j.item.text.trim()) out.push({ type: 'detail', kind: 'thought', text: j.item.text });
        else if (j.item?.type === 'file_change') {
          const files = (Array.isArray(j.item.changes) ? j.item.changes : []).map((c: { path?: string }) => c?.path).filter(Boolean) as string[];
          out.push({ type: 'activity', act: 'edit', label: files.length ? `Edited ${files.slice(0, 3).map((f) => shortPath(f, ctx?.cwd)).join(', ')}${files.length > 3 ? ` +${files.length - 3} more` : ''}` : 'Edited files' });
        }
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
