/** Normalized event model: every agent adapter maps its own stream onto this. */
/** Built-in agents have fixed ids; custom agents (JSON plugins) add more, so the id is just a string. */
export type AgentId = string;
export type BuiltinAgent = 'claude' | 'agy' | 'codex';

/** read = may inspect/search only. write = may edit files inside its workdir. */
export type AccessMode = 'read' | 'write';

/** What kind of thing an agent is doing, for the live view (icons / grouping). */
export type ActivityKind = 'read' | 'search' | 'edit' | 'run' | 'web' | 'think' | 'other';

export type AgentEvent =
  | { type: 'activity'; act: ActivityKind; label: string }
  /** What a tool returned (command output, file contents, search hits) or what the agent was thinking. Verbose views only. */
  | { type: 'detail'; kind: 'result' | 'thought' | 'change'; text: string; ok?: boolean }
  | { type: 'session'; sessionId: string }
  | { type: 'text'; text: string; delta?: boolean }
  | { type: 'usage'; inputTokens: number; outputTokens: number; costUsd?: number }
  | { type: 'rate_limit'; detail: string }
  | { type: 'error'; message: string }
  | { type: 'done'; ok: boolean; text?: string };

export interface RunOpts {
  prompt: string;
  cwd: string;
  mode: AccessMode;
  model?: string;
  /** Reasoning effort (agent-specific scale). Empty/undefined = the CLI's default. */
  effort?: string;
  /** Hard wall-clock limit enforced by the kernel, in ms. */
  timeoutMs: number;
  /** Kill the agent if it produces no output at all for this long. 0/undefined = off. */
  stallMs?: number;
  /** Groups agent processes (usually the run id) so one run can be stopped without touching others. */
  tag?: string;
  /** Called on any raw output (used for heartbeats / monitoring). */
  onActivity?: () => void;
}

export interface Command {
  cmd: string;
  args: string[];
  env?: Record<string, string>;
  /** Text piped to stdin (null = close stdin immediately). */
  stdin?: string | null;
}

/** One launchable "seat" of an agent. AGY accounts are N slots sharing one brain. */
export interface Slot {
  id: string;            // e.g. "agy:2"
  label: string;         // human label, e.g. account email
  /** Launch prefix, e.g. ["agy-account","2"]. Adapter appends its own args. */
  prefix: string[];
  /** Extra environment for this slot only (e.g. a different API key or config dir per account). */
  env?: Record<string, string>;
}

export interface AdapterMeta {
  label: string;
  /** Effort values this agent accepts (empty = the agent has no effort setting). */
  efforts: string[];
  /** Can this agent be run strictly read-only? If not, the planner only gives it editing steps. */
  canRead: boolean;
  /** Default description shown to the head until the user edits it. */
  strengths: string;
  custom?: boolean;
}

export interface Adapter {
  id: AgentId;
  meta: AdapterMeta;
  /** True for plain-text agents with no "done" event: exit code 0 means success. */
  okOnExit?: boolean;
  /** Find usable slots on this machine. Empty array = agent not installed. */
  detect(): Promise<Slot[]>;
  build(slot: Slot, opts: RunOpts): Command;
  /** Parse one stdout line into zero or more normalized events. */
  /** `ctx.cwd` is the agent's working directory, so labels can show paths relative to it. */
  parse(line: string, ctx?: { cwd: string }): AgentEvent[];
}

export interface RunResult {
  ok: boolean;
  text: string;
  events: AgentEvent[];
  durationMs: number;
  timedOut: boolean;
  stalled: boolean;
  exitCode: number | null;
  stderrTail: string;
  usage: { inputTokens: number; outputTokens: number; costUsd?: number };
  rateLimited: boolean;
}
