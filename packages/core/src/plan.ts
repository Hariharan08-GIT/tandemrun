import type { AccessMode, AgentId } from './types.ts';
import type { TandemrunConfig } from './config.ts';
import type { AgentScores } from './store.ts';
import { designAgent, isUiText } from './design.ts';

export interface PlanStep {
  id: string;
  agent: AgentId;
  mode: AccessMode;
  goal: string;
  /** Ids of earlier steps whose output this step receives. */
  needs: string[];
}
export interface Plan { steps: PlanStep[]; note?: string }

export type Decision =
  | { action: 'done'; reason: string }
  | { action: 'add_steps'; reason: string; steps: PlanStep[] }
  | { action: 'give_up'; reason: string };

export interface Validated<T> { ok: true; value: T }
export interface Invalid { ok: false; error: string }

/** The text inside the first ``` fence (an optional "json" tag and blank space after the opening fence are skipped). Plain scanning, so it stays linear on hostile input. */
function fencedBlock(t: string): string | null {
  const open = t.indexOf('```');
  if (open < 0) return null;
  let i = open + 3;
  if (t.slice(i, i + 4).toLowerCase() === 'json') i += 4;
  while (i < t.length && /\s/.test(t[i]!)) i++;
  const close = t.indexOf('```', i);
  return close < 0 ? null : t.slice(i, close);
}

/** Pull the first balanced JSON object out of free text (handles ```json fences and chatter). */
export function extractJson(text: string): unknown {
  const t = text.trim();
  const fence = fencedBlock(t);
  const candidates = fence !== null ? [fence, t] : [t];
  for (const c of candidates) {
    const start = c.indexOf('{');
    for (let s = start; s >= 0 && s < c.length; s = c.indexOf('{', s + 1)) {
      let depth = 0, inStr = false, esc = false;
      for (let i = s; i < c.length; i++) {
        const ch = c[i]!;
        if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) {
          try { return JSON.parse(c.slice(s, i + 1)); } catch { break; }
        }
      }
    }
  }
  throw new Error('no JSON object found in head output');
}

interface Rules { available: AgentId[]; maxSteps: number; existingIds?: string[]; /** Agents that cannot be run read-only may only get "write" steps. */ canRead?: (a: AgentId) => boolean }

/** Strict kernel-side validation: the head's output is untrusted input. */
export function validateSteps(raw: unknown, r: Rules): Validated<PlanStep[]> | Invalid {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: '"steps" must be a non-empty array' };
  const seen = new Set(r.existingIds ?? []);
  if (seen.size + raw.length > r.maxSteps) return { ok: false, error: `too many steps (max ${r.maxSteps} per run)` };
  const out: PlanStep[] = [];
  for (const [i, s] of raw.entries() as IterableIterator<[number, any]>) {
    const where = `step ${i + 1}`;
    if (!s || typeof s !== 'object') return { ok: false, error: `${where}: not an object` };
    if (typeof s.id !== 'string' || !/^[a-zA-Z0-9_-]{1,24}$/.test(s.id)) return { ok: false, error: `${where}: bad id` };
    if (seen.has(s.id)) return { ok: false, error: `${where}: duplicate id "${s.id}"` };
    if (!r.available.includes(s.agent)) return { ok: false, error: `${where}: agent "${s.agent}" is not available (use one of ${r.available.join(', ')})` };
    if (s.mode !== 'read' && s.mode !== 'write') return { ok: false, error: `${where}: mode must be "read" or "write"` };
    if (s.mode === 'read' && r.canRead && !r.canRead(s.agent)) return { ok: false, error: `${where}: agent "${s.agent}" cannot run read-only steps (give it a "write" step, or use another agent for this step)` };
    if (typeof s.goal !== 'string' || !s.goal.trim() || s.goal.length > 3000) return { ok: false, error: `${where}: goal must be 1-3000 chars` };
    const needs = s.needs ?? [];
    if (!Array.isArray(needs) || needs.some((n: unknown) => typeof n !== 'string' || !seen.has(n)))
      return { ok: false, error: `${where}: "needs" may only reference EARLIER step ids` };
    seen.add(s.id);
    out.push({ id: s.id, agent: s.agent, mode: s.mode, goal: s.goal.trim(), needs });
  }
  return { ok: true, value: out };
}

export function validatePlan(raw: unknown, r: Rules): Validated<Plan> | Invalid {
  const steps = (raw as any)?.steps;
  const v = validateSteps(steps, r);
  if (!v.ok) return v;
  if (!v.value.some((s) => s.mode === 'write')) return { ok: false, error: 'plan has no "write" step, so nothing would be built' };
  return { ok: true, value: { steps: v.value, note: typeof (raw as any).note === 'string' ? (raw as any).note : undefined } };
}

export function validateDecision(raw: unknown, r: Rules): Validated<Decision> | Invalid {
  const o = raw as any;
  const reason = typeof o?.reason === 'string' ? o.reason.slice(0, 500) : '';
  if (o?.action === 'done') return { ok: true, value: { action: 'done', reason } };
  if (o?.action === 'give_up') return { ok: true, value: { action: 'give_up', reason } };
  if (o?.action === 'add_steps') {
    const v = validateSteps(o.steps, r);
    return v.ok ? { ok: true, value: { action: 'add_steps', reason, steps: v.value } } : v;
  }
  return { ok: false, error: 'action must be "done", "add_steps" or "give_up"' };
}

export type Scores = Record<string, AgentScores>;
const ROLE_SKILLS: Record<'research' | 'build' | 'review', string[]> = { research: ['research'], build: ['code', 'bugfix'], review: ['review'] };

/** Mean measured score over the skills, or null if this agent was not measured on them. */
export function skillScore(sc: AgentScores | undefined, skills: string[]): number | null {
  const v = skills.map((k) => sc?.skills[k]?.score).filter((x): x is number => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Best measured agent for a role (needs measurements for at least two agents), else the configured one. */
export function bestAgent(role: 'research' | 'build' | 'review', cfg: TandemrunConfig, available: AgentId[], scores?: Scores, canRead: (a: AgentId) => boolean = () => true): AgentId {
  // research/review steps are read-only, so only agents that can run read-only qualify
  const eligible = role === 'build' ? available : available.filter(canRead);
  if (!eligible.length) return available[0]!;
  const configured = eligible.includes(cfg.roles[role]) ? cfg.roles[role] : eligible.includes(cfg.head) ? cfg.head : eligible[0]!;
  if (!cfg.useCalibration || !scores) return configured;
  const ranked = eligible.map((a) => ({ a, s: skillScore(scores[a], ROLE_SKILLS[role]) })).filter((x): x is { a: AgentId; s: number } => x.s !== null);
  if (ranked.length < 2) return configured;
  ranked.sort((x, y) => y.s - x.s || (x.a === configured ? -1 : y.a === configured ? 1 : 0));
  return ranked[0]!.a;
}

/** One line telling the head what was actually measured for this agent on this machine. */
export function measuredLine(agent: AgentId, scores?: Scores): string {
  const sc = scores?.[agent];
  if (!sc || !Object.keys(sc.skills).length) return '';
  const parts = Object.entries(sc.skills).map(([k, v]) => `${k} ${Math.round(v.score * 100)}%`);
  const avg = Object.values(sc.skills).reduce((a, v) => a + v.avgMs, 0) / Object.values(sc.skills).length;
  return `\n    measured here: ${parts.join(', ')} (about ${Math.round(avg / 1000)}s per task)${sc.stale ? ' — measured with different model/effort settings than now, so a rough guide' : ''}`;
}

/** Used when the head cannot produce a valid plan: the Phase 0 research -> build -> review shape. */
export function fallbackPlan(task: string, cfg: TandemrunConfig, available: AgentId[], scores?: Scores, canRead?: (a: AgentId) => boolean): Plan {
  const ui = cfg.designRouting !== false && isUiText(task);
  const pick = (role: 'research' | 'build' | 'review'): AgentId => (ui && role !== 'research' && available.includes(designAgent(cfg, available)) ? designAgent(cfg, available) : bestAgent(role, cfg, available, scores, canRead));
  return {
    note: 'fallback plan (head could not produce a valid one)',
    steps: [
      { id: 's1', agent: pick('research'), mode: 'read', needs: [], goal: `Research how to do this in the repository: ${task}` },
      { id: 's2', agent: pick('build'), mode: 'write', needs: ['s1'], goal: `Implement: ${task}` },
      { id: 's3', agent: pick('review'), mode: 'read', needs: ['s2'], goal: `Review the implementation of: ${task}. Reply APPROVE or REQUEST_CHANGES first.` },
    ],
  };
}

const STEP_SCHEMA = `{ "id": "s1", "agent": "<agent>", "mode": "read" | "write", "goal": "<what this step must achieve>", "needs": ["<earlier step ids>"] }`;

export function planPrompt(task: string, cfg: TandemrunConfig, available: AgentId[], files: string, scores?: Scores, canRead: (a: AgentId) => boolean = () => true): string {
  return `You are the HEAD agent of a team of coding agents. Plan the work; do not do it now.
Reply with ONE JSON object and nothing else.

TEAM (agent: strengths):
${available.map((a) => `- ${a}${a === cfg.head ? ' (you, the head)' : ''}: ${cfg.strengths[a] ?? ''}${canRead(a) ? '' : ' (EDIT-ONLY: cannot do read-only steps such as research or review)'}${cfg.useCalibration ? measuredLine(a, scores) : ''}`).join('\n')}

RULES
- 2 to 6 steps. Step ids are s1, s2, ... "needs" lists EARLIER step ids whose output the step receives.
- mode "read" = inspect/research/review only (these may run in parallel). mode "write" = edit files (these run one at a time).
- Give each step to the agent best suited to it. Give UI/frontend and review steps to yourself (${cfg.head}) when available.
- For interface work, the step's goal must state the look and feel wanted (mood, audience, style direction, what the page or screen is for), not only the features, so the builder can make design choices. Do not ask for "simple" or "basic" unless the user did.
- Include at least one "write" step and finish with a "read" review step that must answer APPROVE or REQUEST_CHANGES first.
- Do NOT put shell commands to run in the plan; the system runs the project's tests itself.
${cfg.useCalibration ? '- Where a "measured here" line exists, it is real data from this machine: prefer the agent that scored higher for that kind of work, even over the descriptions above.\n' : ''}${houseRules(cfg, true)}

SCHEMA
{ "note": "<one-line strategy>", "steps": [ ${STEP_SCHEMA} ] }

REPOSITORY FILES (top level):
${files || '(empty repository)'}

TASK
${task}`;
}

export interface Digest {
  task: string;
  round: number;
  steps: { id: string; agent: string; mode: string; status: string; goal: string; summary: string }[];
  changedFiles: string[];
  verify: string; // 'passed' | 'FAILED: ...' | 'not configured'
  remainingSteps: number;
}

export function houseRules(cfg: TandemrunConfig, forHead = false, agent?: AgentId): string {
  const parts = [cfg.instructions.global, forHead ? cfg.instructions.head : '', agent ? cfg.instructions.byAgent[agent] ?? '' : ''].map((x) => x.trim()).filter(Boolean);
  return parts.length ? `\nUSER'S HOUSE RULES (follow these):\n${parts.join('\n')}\n` : '';
}

export function decisionPrompt(d: Digest, cfg: TandemrunConfig, available: AgentId[]): string {
  return `You are the HEAD agent supervising a team. Decide what happens next. Reply with ONE JSON object and nothing else.

TASK: ${d.task}
ROUND: ${d.round} (you may add steps at most ${cfg.maxRounds} times in total)

STEPS SO FAR:
${d.steps.map((s) => `- ${s.id} [${s.agent}/${s.mode}] ${s.status}: ${s.goal.slice(0, 120)}\n    result: ${s.summary.slice(0, 400).replace(/\n/g, ' ')}`).join('\n')}

FILES CHANGED: ${d.changedFiles.join(', ') || '(none)'}
TESTS: ${d.verify}

OPTIONS
- {"action":"done","reason":"..."}  only if the task is complete, the tests did not fail, and the review (if any) approved.
- {"action":"add_steps","reason":"...","steps":[${STEP_SCHEMA}]}  to fix problems or retry failed work. Available agents: ${available.join(', ')}. At most ${d.remainingSteps} more steps. "needs" may reference ANY existing step id. After a write step, add a read review step.
- {"action":"give_up","reason":"..."}  if it cannot succeed.\n${houseRules(cfg, true)}`;
}

export function repairPrompt(original: string, error: string): string {
  return `${original}\n\nYour previous reply was rejected: ${error}\nReply again with ONE valid JSON object and nothing else.`;
}
