import { accessSync, constants, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Adapter, AdapterMeta, AgentEvent, AgentId, Slot } from './types.ts';
import { MODEL_RE_SOURCE } from './safe.ts';
import { which } from './util.ts';

type Json = Record<string, any>;

export interface AgentSpec {
  id: string; label: string; detect: string;
  command: string[]; promptVia: 'arg' | 'stdin';
  /** Extra args that make the agent strictly read-only. null = it cannot be made read-only. */
  read: string[] | null;
  /** Extra args for steps that may edit files. */
  write: string[];
  model?: string[]; effort?: string[]; efforts: string[];
  output:
    | { format: 'text' }
    | { format: 'jsonl'; text?: { when?: Json; path: string }; done?: { when?: Json; okPath?: string; okEquals?: unknown; textPath?: string } };
  env: Record<string, string>;
  slots: { label: string; env: Record<string, string> }[];
  strengths: string;
}

export const BUILTIN_IDS = ['claude', 'agy', 'codex'];
const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'cmd', 'cmd.exe', 'powershell', 'pwsh', 'powershell.exe']);
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,40}$/;

const strArray = (v: unknown, what: string, max = 40): string[] => {
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || x.length > 1000)) throw new Error(`${what} must be a list of at most ${max} short strings`);
  return v as string[];
};

/** Validate an untrusted JSON agent description. Never throws: returns the reason. */
export function parseAgentSpec(raw: unknown): { ok: true; spec: AgentSpec } | { ok: false; error: string } {
  try {
    if (!raw || typeof raw !== 'object') throw new Error('must be a JSON object');
    const r = raw as Json;
    if (typeof r.id !== 'string' || !/^[a-z][a-z0-9-]{1,19}$/.test(r.id)) throw new Error('"id" must be 2-20 chars: lowercase letters, digits, dashes, starting with a letter');
    if (BUILTIN_IDS.includes(r.id)) throw new Error(`"${r.id}" is a built-in agent id`);
    const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 40) : r.id;
    if (typeof r.detect !== 'string' || !r.detect.trim() || /\s/.test(r.detect)) throw new Error('"detect" must be the executable name (no spaces)');
    const command = strArray(r.command, '"command"');
    if (!command.length) throw new Error('"command" must not be empty');
    if (SHELLS.has(basename(command[0]!).toLowerCase())) throw new Error('"command" must not start with a shell (sh, bash, cmd, powershell…): the prompt could then be interpreted as shell code. Point it at the agent\'s own executable or at a script file.');
    const promptVia = r.promptVia === 'stdin' ? 'stdin' : r.promptVia === undefined || r.promptVia === 'arg' ? 'arg' : (() => { throw new Error('"promptVia" must be "arg" or "stdin"'); })();
    if (promptVia === 'arg' && !command.some((c) => c.includes('{prompt}'))) throw new Error('with promptVia "arg", "command" must contain "{prompt}" (or set promptVia to "stdin")');
    if (promptVia === 'stdin' && command.some((c) => c.includes('{prompt}'))) throw new Error('"{prompt}" cannot be used with promptVia "stdin"');
    const read = r.read === null ? null : strArray(r.read ?? [], '"read"');
    if (r.read === undefined) throw new Error('"read" is required: give the args that make the agent strictly read-only, or null if it cannot be (then it will only get editing steps)');
    const write = strArray(r.write ?? [], '"write"');
    const efforts = r.efforts === undefined ? [] : strArray(r.efforts, '"efforts"', 10);
    if (efforts.some((e) => !TOKEN.test(e))) throw new Error('"efforts" values may only contain letters, digits and . _ : / -');
    const output = r.output ?? { format: 'text' };
    if (output.format !== 'text' && output.format !== 'jsonl') throw new Error('"output.format" must be "text" or "jsonl"');
    if (output.format === 'jsonl') {
      if (output.text && typeof output.text.path !== 'string') throw new Error('"output.text.path" must be a string');
      if (output.done && output.done.okPath !== undefined && typeof output.done.okPath !== 'string') throw new Error('"output.done.okPath" must be a string');
      if (!output.text && !output.done?.textPath) throw new Error('jsonl output needs "text" and/or "done.textPath" to find the answer');
    }
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.env ?? {})) { if (!/^[A-Z_][A-Z0-9_]*$/.test(k) || typeof v !== 'string' || v.length > 2000) throw new Error(`bad env entry "${k}"`); env[k] = v; }
    const slots = (r.slots ?? []) as Json[];
    if (!Array.isArray(slots) || slots.length > 10) throw new Error('"slots" must be a list of at most 10 accounts');
    const outSlots = slots.map((s, i) => {
      const e: Record<string, string> = {};
      for (const [k, v] of Object.entries(s?.env ?? {})) { if (!/^[A-Z_][A-Z0-9_]*$/.test(k) || typeof v !== 'string' || v.length > 2000) throw new Error(`bad env entry "${k}" in slot ${i + 1}`); e[k] = v; }
      return { label: typeof s?.label === 'string' && s.label ? s.label.slice(0, 60) : `account ${i + 1}`, env: e };
    });
    return { ok: true, spec: {
      id: r.id, label, detect: r.detect.trim(), command, promptVia, read, write,
      model: r.model === undefined ? undefined : strArray(r.model, '"model"', 6), effort: r.effort === undefined ? undefined : strArray(r.effort, '"effort"', 6),
      efforts, output, env, slots: outSlots,
      strengths: typeof r.strengths === 'string' ? r.strengths.slice(0, 600) : `a custom agent (${label})`,
    } };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

const get = (o: any, path: string): unknown => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const matches = (o: any, when?: Json) => !when || Object.entries(when).every(([k, v]) => get(o, k) === v);

const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(prompt|model|effort|cwd)\}/g, (_, k) => vars[k] ?? '');

/** Turn a validated spec into a normal adapter. Safety lives in `read`/`write`: the spec author states how each mode is enforced. */
export function genericAdapter(spec: AgentSpec): Adapter {
  const jsonl = spec.output.format === 'jsonl' ? spec.output : null;
  const meta: AdapterMeta = { label: spec.label, efforts: spec.efforts, canRead: spec.read !== null, strengths: spec.strengths, custom: true };
  return {
    id: spec.id, meta, okOnExit: !(jsonl && jsonl.done),
    async detect() {
      let found = false;
      try { accessSync(spec.detect, constants.X_OK); found = true; } catch { found = which(spec.detect) !== null; }
      if (!found) return [];
      const base: Slot[] = spec.slots.length
        ? spec.slots.map((s, i) => ({ id: `${spec.id}:${i + 1}`, label: s.label, prefix: [], env: s.env }))
        : [{ id: `${spec.id}:1`, label: spec.label, prefix: [] }];
      return base;
    },
    build(slot, o) {
      const vars = { prompt: o.prompt, model: o.model ?? '', effort: o.effort ?? '', cwd: o.cwd };
      const modeArgs = (o.mode === 'read' ? spec.read ?? (() => { throw new Error(`${spec.id} cannot run read-only steps`); })() : spec.write).map((a) => fill(a, vars));
      const modelArgs = o.model && spec.model ? spec.model.map((a) => fill(a, vars)) : [];
      const effortArgs = o.effort && spec.effort ? spec.effort.map((a) => fill(a, vars)) : [];
      const out: string[] = [];
      let placed = false;
      for (const c of spec.command) {
        if (c === '{mode_args}') { out.push(...modeArgs); placed = true; }
        else if (c === '{model_args}') out.push(...modelArgs);
        else if (c === '{effort_args}') out.push(...effortArgs);
        else out.push(fill(c, vars));
      }
      if (!placed) out.push(...modeArgs);
      if (!spec.command.includes('{model_args}')) out.push(...modelArgs);
      if (!spec.command.includes('{effort_args}')) out.push(...effortArgs);
      const [cmd, ...args] = out;
      return { cmd: cmd!, args, env: { ...spec.env, ...(slot.env ?? {}) }, stdin: spec.promptVia === 'stdin' ? o.prompt : null };
    },
    parse(line): AgentEvent[] {
      if (!jsonl) return [{ type: 'text', text: line + '\n' }];
      let j: any;
      try { j = JSON.parse(line); } catch { return []; }
      const ev: AgentEvent[] = [];
      if (jsonl.text && matches(j, jsonl.text.when)) { const t = get(j, jsonl.text.path); if (typeof t === 'string' && t) ev.push({ type: 'text', text: t }); }
      if (jsonl.done && matches(j, jsonl.done.when)) {
        const ok = jsonl.done.okPath === undefined ? true : get(j, jsonl.done.okPath) === jsonl.done.okEquals;
        const t = jsonl.done.textPath ? get(j, jsonl.done.textPath) : undefined;
        ev.push({ type: 'done', ok, text: typeof t === 'string' ? t : undefined });
      }
      return ev;
    },
  };
}

/** Load every *.json in a folder; broken files are reported, never fatal. */
export function loadSpecs(dir: string): { specs: AgentSpec[]; errors: { file: string; error: string }[] } {
  const specs: AgentSpec[] = []; const errors: { file: string; error: string }[] = [];
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return { specs, errors }; }
  const seen = new Set<string>();
  for (const f of files) {
    try {
      const v = parseAgentSpec(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (!v.ok) { errors.push({ file: f, error: v.error }); continue; }
      if (seen.has(v.spec.id)) { errors.push({ file: f, error: `duplicate agent id "${v.spec.id}"` }); continue; }
      seen.add(v.spec.id); specs.push(v.spec);
    } catch (e) { errors.push({ file: f, error: 'not valid JSON: ' + (e as Error).message.slice(0, 120) }); }
  }
  return { specs, errors };
}

export type { AgentId };

/** Path of the JSON file that defines custom agent `id`, if any. */
export function findSpecFile(dir: string, id: string): string | null {
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return null; }
  for (const f of files) { try { if (JSON.parse(readFileSync(join(dir, f), 'utf8'))?.id === id) return join(dir, f); } catch { /* skip */ } }
  return null;
}
