import type { Adapter, AgentEvent } from '../types.ts';
import { RATE_LIMIT_RE, safeArg, tryJson, which } from '../util.ts';
import { describeChange, describeTool } from '../activity.ts';

const READ_TOOLS = 'Read,Grep,Glob,WebSearch,WebFetch';
const WRITE_TOOLS = 'Read,Grep,Glob,Edit,Write,NotebookEdit';

export const claude: Adapter = {
  id: 'claude',
  meta: { label: 'Claude', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], canRead: true, strengths: 'planning, review, frontend/UI design, tricky debugging; strong at everything.' },
  async detect() {
    return which('claude') ? [{ id: 'claude:1', label: 'Claude Code', prefix: ['claude'] }] : [];
  },
  build(slot, o) {
    const [cmd, ...pre] = slot.prefix;
    const args = [...pre, '-p', '--output-format', 'stream-json', '--verbose',
      '--allowedTools', o.mode === 'write' ? WRITE_TOOLS : READ_TOOLS];
    // Unlisted tools are denied in non-interactive mode, so 'read' can never edit.
    if (o.mode === 'write') args.push('--permission-mode', 'acceptEdits');
    const model = safeArg(o.model), effort = safeArg(o.effort);
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    return { cmd: cmd!, args, stdin: o.prompt };
  },
  parse(line, ctx) {
    const j = tryJson(line);
    if (!j) return [];
    const out: AgentEvent[] = [];
    if (j.type === 'system' && j.subtype === 'init' && j.session_id) out.push({ type: 'session', sessionId: j.session_id });
    else if (j.type === 'assistant') {
      for (const b of j.message?.content ?? []) {
        if (b.type === 'text' && b.text) out.push({ type: 'text', text: b.text });
        else if (b.type === 'tool_use' && b.name) {
          out.push({ type: 'activity', ...describeTool(String(b.name), b.input, ctx?.cwd) });
          const change = describeChange(String(b.name), b.input);
          if (change) out.push({ type: 'detail', kind: 'change', text: change });
        }
        else if (b.type === 'thinking') {
          out.push({ type: 'activity', act: 'think', label: 'Thinking…' });
          if (typeof b.thinking === 'string' && b.thinking.trim()) out.push({ type: 'detail', kind: 'thought', text: b.thinking });
        }
      }
    } else if (j.type === 'user') {
      // The tool results Claude Code sends back to the model: what a command printed, what a file contained.
      for (const b of Array.isArray(j.message?.content) ? j.message.content : []) {
        if (b.type !== 'tool_result') continue;
        const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x: { text?: string }) => x?.text ?? '').join('\n') : '';
        if (text.trim()) out.push({ type: 'detail', kind: 'result', text, ok: b.is_error !== true });
      }
    } else if (j.type === 'rate_limit_event') {
      const st = j.rate_limit_info?.status;
      if (st && st !== 'allowed' && st !== 'allowed_warning') out.push({ type: 'rate_limit', detail: String(st) });
    } else if (j.type === 'result') {
      const u = j.usage ?? {};
      out.push({ type: 'usage', inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        outputTokens: u.output_tokens ?? 0, costUsd: j.total_cost_usd });
      const failed = j.is_error === true || (j.subtype && j.subtype !== 'success');
      if (failed && RATE_LIMIT_RE.test(String(j.result ?? ''))) out.push({ type: 'rate_limit', detail: String(j.result) });
      out.push({ type: 'done', ok: !failed, text: typeof j.result === 'string' ? j.result : undefined });
    }
    return out;
  },
};
