// Turns an agent's tool calls into short, plain labels ("Reading src/app.ts", "Running npm test")
// so the UI and terminal can show what each agent is doing right now. Pure functions, no I/O.
import type { ActivityKind } from './types.ts';

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** Show paths inside the agent's working directory relative to it. */
const rel = (s: string, cwd?: string) => (cwd ? s.split(cwd.replace(/\/$/, '') + '/').join('') : s);

/** Absolute paths are long and noisy: keep the last three segments. */
export function shortPath(p: unknown, cwd?: string): string {
  const s = rel(String(p ?? '').trim(), cwd);
  if (!s) return 'a file';
  const parts = s.split('/').filter(Boolean);
  return parts.length > 3 ? '…/' + parts.slice(-3).join('/') : s;
}

/** `/usr/bin/zsh -lc 'cat a.js'` -> `cat a.js` (Codex wraps every command in a login shell). */
export function shortCommand(cmd: unknown, cwd?: string): string {
  let s = rel(String(cmd ?? '').trim(), cwd);
  // "<path>/zsh -lc <command>": split by hand (no backtracking on long or odd input)
  const m = /^(\S+)\s+(-\w*c)\s/.exec(s);
  if (m && /^(?:ba|z|fi|da)?sh$/.test(m[1]!.split('/').pop()!)) {
    let rest = s.slice(m[0].length).trim();
    const q = rest[0];
    if ((q === "'" || q === '"') && rest.length > 1 && rest.endsWith(q)) rest = rest.slice(1, -1);
    s = rest;
  }
  return clip(s, 80);
}

export interface Described { act: ActivityKind; label: string }

/** Map a tool name + its input to a label. Knows the common tool names of all three built-in agents; anything else is "Using <tool>". */
export function describeTool(name: string, input: Record<string, unknown> | undefined, cwd?: string): Described {
  const i = input ?? {};
  const n = name.toLowerCase().replace(/[^a-z]/g, '');
  const path = i.file_path ?? i.path ?? i.Path ?? i.AbsolutePath ?? i.TargetFile ?? i.notebook_path ?? i.filePath;
  const query = i.pattern ?? i.query ?? i.Query ?? i.Pattern ?? i.SearchPath;
  if (['read', 'readfile', 'viewfile', 'view', 'cat'].includes(n)) return { act: 'read', label: `Reading ${shortPath(path, cwd)}` };
  if (['grep', 'search', 'grepsearch', 'codebasesearch', 'findbyname', 'glob', 'listdir', 'ls'].includes(n)) {
    return { act: 'search', label: n === 'glob' || n === 'findbyname' ? `Finding files ${clip(String(query ?? path ?? ''), 50)}`.trim() : n === 'listdir' || n === 'ls' ? `Listing ${shortPath(path, cwd)}` : `Searching for "${clip(String(query ?? ''), 50)}"` };
  }
  if (['edit', 'multiedit', 'replacefilecontent', 'editfile', 'notebookedit', 'applypatch', 'strreplace'].includes(n)) return { act: 'edit', label: `Editing ${shortPath(path, cwd)}` };
  if (['write', 'writefile', 'writetofile', 'createfile'].includes(n)) return { act: 'edit', label: `Writing ${shortPath(path, cwd)}` };
  if (['bash', 'runcommand', 'shell', 'exec', 'commandexecution'].includes(n)) return { act: 'run', label: `Running ${shortCommand(i.command ?? i.CommandLine ?? i.cmd, cwd)}` };
  if (['websearch', 'searchweb'].includes(n)) return { act: 'web', label: `Searching the web: ${clip(String(i.query ?? i.Query ?? ''), 60)}` };
  if (['webfetch', 'readurlcontent', 'fetch'].includes(n)) {
    let host = String(i.url ?? i.Url ?? '');
    try { host = new URL(host).host; } catch { /* keep as is */ }
    return { act: 'web', label: `Fetching ${clip(host, 50) || 'a web page'}` };
  }
  if (n === 'task' || n === 'agent') return { act: 'other', label: `Delegating: ${clip(String(i.description ?? ''), 60)}` };
  return { act: 'other', label: `Using ${name}` };
}

/** For an edit or write tool call: the change itself as plain text ("- old" / "+ new"), so verbose views can show it. Empty for other tools. */
export function describeChange(name: string, input: Record<string, unknown> | undefined): string {
  const i = input ?? {}; const n = name.toLowerCase().replace(/[^a-z]/g, '');
  const lines = (t: unknown, mark: string) => String(t ?? '').split('\n').map((l) => mark + ' ' + l).join('\n');
  if (['edit', 'strreplace', 'editfile'].includes(n) && (i.old_string != null || i.new_string != null)) return [i.old_string ? lines(i.old_string, '-') : '', lines(i.new_string, '+')].filter(Boolean).join('\n');
  if (n === 'multiedit' && Array.isArray(i.edits)) return (i.edits as Record<string, unknown>[]).map((e) => [e.old_string ? lines(e.old_string, '-') : '', lines(e.new_string, '+')].filter(Boolean).join('\n')).join('\n');
  if (['write', 'writefile', 'writetofile', 'createfile'].includes(n)) return lines(i.content ?? i.file_text ?? i.CodeContent ?? '', '+');
  return '';
}
