import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Adapter, AgentEvent, Slot } from '../types.ts';
import { AUTH_RE, RATE_LIMIT_RE, safeArg, tryJson, which } from '../util.ts';
import { describeChange, describeTool } from '../activity.ts';

const POOL_DIR = join(homedir(), '.gemini-accounts');

function accountEmail(n: string): string {
  try {
    const raw = readFileSync(join(POOL_DIR, n, 'antigravity-oauth-token'), 'utf8');
    return /"id_token_email":\s*"([^"]+)"/.exec(raw)?.[1] ?? `account ${n}`;
  } catch { return `account ${n}`; }
}

/**
 * AGY is ONE agent (shared brain, skills, conversations) reached through N
 * accounts that differ only in login + quota. Each account is a Slot of a pool.
 */
export const agy: Adapter = {
  id: 'agy',
  meta: { label: 'AGY', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], canRead: true, strengths: 'writing and fixing code, implementing features, writing tests. Weak at visual/frontend design.' },
  async detect() {
    if (which('agy-account')) {
      let names: string[] = [];
      try { names = readdirSync(POOL_DIR).filter((d) => !d.startsWith('.')); } catch { /* no extra accounts */ }
      names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const all = ['1', ...names.filter((n) => n !== '1')];
      return all.map<Slot>((n) => ({ id: `agy:${n}`, label: n === '1' ? 'primary account' : accountEmail(n), prefix: ['agy-account', n] }));
    }
    return which('agy') ? [{ id: 'agy:1', label: 'agy', prefix: ['agy'] }] : [];
  },
  build(slot, o) {
    const [cmd, ...pre] = slot.prefix;
    // Never rely on agy's default "always-proceed": force an explicit mode + sandbox.
    const args = [...pre, '--sandbox', '--mode', o.mode === 'write' ? 'accept-edits' : 'plan',
      '--output-format', 'stream-json'];
    const model = safeArg(o.model), effort = safeArg(o.effort);
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    args.push('-p', o.prompt);
    return { cmd: cmd!, args, stdin: null };
  },
  parse(line, ctx) {
    const j = tryJson(line);
    if (!j) {
      // Plain-text lines are auth prompts or CLI errors, not agent output.
      if (AUTH_RE.test(line)) return [{ type: 'error', message: 'needs login: ' + line.trim().slice(0, 160) }, { type: 'done', ok: false }];
      if (RATE_LIMIT_RE.test(line)) return [{ type: 'rate_limit', detail: line.trim().slice(0, 200) }];
      return [];
    }
    const out: AgentEvent[] = [];
    if (j.event === 'init' && j.conversation_id) out.push({ type: 'session', sessionId: j.conversation_id });
    else if (j.event === 'step_update') {
      const s = j.step_update ?? {};
      if (s.step_type === 'agent_response' && s.text_delta) out.push({ type: 'text', text: s.text_delta, delta: true });
      else if (s.step_type === 'tool' && s.state === 'ACTIVE') {
        const name = String(s.tool_name ?? s.tool_info?.name ?? 'tool');
        out.push({ type: 'activity', ...describeTool(name, s.tool_info?.parameters, ctx?.cwd) });
        const change = describeChange(name, s.tool_info?.parameters);
        if (change) out.push({ type: 'detail', kind: 'change', text: change });
      }
      else if (s.step_type === 'tool') {
        // A finished tool call: show what it returned, if AGY reports it (the field name varies by tool).
        const o = s.output ?? s.tool_output ?? s.result ?? s.tool_result ?? s.stdout;
        const text = typeof o === 'string' ? o : o && typeof o === 'object' ? JSON.stringify(o, null, 1) : '';
        if (text.trim()) out.push({ type: 'detail', kind: 'result', text });
      }
    } else if (j.event === 'result') {
      const r = j.result ?? {};
      const u = r.usage ?? {};
      out.push({ type: 'usage', inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0 });
      const ok = r.status === 'SUCCESS';
      if (!ok && RATE_LIMIT_RE.test(JSON.stringify(r))) out.push({ type: 'rate_limit', detail: String(r.status) });
      out.push({ type: 'done', ok, text: typeof r.response === 'string' ? r.response : undefined });
    } else if (j.event === 'error') {
      const msg = String(j.error?.message ?? j.message ?? 'agy error');
      if (RATE_LIMIT_RE.test(msg)) out.push({ type: 'rate_limit', detail: msg });
      out.push({ type: 'error', message: msg });
    }
    return out;
  },
};
