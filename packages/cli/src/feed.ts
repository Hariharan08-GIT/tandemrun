// How much of a run to print, and how. Pure functions (no I/O) so they can be tested.
import { agentc, c, cols, paintWith, currentTheme, vlen } from './ui.ts';
import type { Verbosity } from '@tandemrun/core';

const RANK: Record<Verbosity, number> = { quiet: 0, normal: 1, detailed: 2, full: 3 };
/** True when `level` shows at least what `needs` shows. */
export const shows = (level: Verbosity, needs: Verbosity) => RANK[level] >= RANK[needs];

/** Word-wrap to `width` columns. Keeps line breaks and indentation, and splits words longer than a line. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(20, width); const lines: string[] = [];
  for (const raw of text.replace(/\r/g, '').replace(/\t/g, '  ').split('\n')) {
    const indent = /^\s*/.exec(raw)![0]; let cur = indent;
    const flush = () => { if (cur.trim() || cur === '') lines.push(cur.trimEnd()); cur = indent; };
    if (!raw.trim()) { lines.push(''); continue; }
    for (let word of raw.trim().split(/\s+/)) {
      while ([...word].length > w - indent.length) { // a very long word: break it
        if (cur.trim()) flush();
        const room = w - indent.length; const chars = [...word];
        lines.push(indent + chars.slice(0, room).join('')); word = chars.slice(room).join('');
      }
      if (vlen(cur) + (cur.trim() ? 1 : 0) + [...word].length > w && cur.trim()) flush();
      cur += (cur.trim() ? ' ' : '') + word;
    }
    flush();
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** At most `max` lines; the rest is summarised so a long listing never buries the run. */
export function limit(lines: string[], max: number): string[] {
  if (lines.length <= max) return lines;
  const head = Math.ceil(max * 0.7), tail = max - head;
  return [...lines.slice(0, head), c.dim(`… ${lines.length - max} more lines`), ...(tail > 0 ? lines.slice(-tail) : [])];
}

const bodyWidth = (indent: number) => Math.max(30, Math.min(cols() - 1, 110) - indent);

/** What an agent said: its whole message under a coloured bar. */
export function sayLines(agent: string, text: string, max = 40): string[] {
  const bar = paintWith(currentTheme().accent)('│');
  const who = agentc(agent.split(':')[0]!);
  const lines = limit(wrap(plainMd(text), bodyWidth(8)), max);
  return [`    ${bar} ${who} ${c.dim('says')}`, ...lines.map((l) => `    ${bar} ${l}`)];
}

/** What a tool returned: dim, indented, trimmed to a few lines. */
export function resultLines(text: string, ok: boolean | undefined, max = 12): string[] {
  const mark = ok === false ? c.bad('┆') : c.dim('┆');
  const lines = limit(wrap(text, bodyWidth(8)), max);
  return lines.map((l) => `      ${mark} ${ok === false ? c.bad(l) : c.dim(l)}`);
}

/** What an edit changed: removed lines red, added lines green. */
export function changeLines(text: string, max = 16): string[] {
  const lines = limit(text.replace(/\r/g, '').split('\n').map((l) => (vlen(l) > bodyWidth(8) ? [...l].slice(0, bodyWidth(8) - 1).join('') + '…' : l)), max);
  return lines.map((l) => `      ${l.startsWith('+') ? c.ok(l) : l.startsWith('-') ? c.bad(l) : c.dim(l)}`);
}

export function thoughtLines(text: string, max = 6): string[] {
  const lines = limit(wrap(text, bodyWidth(10)), max);
  return lines.map((l, i) => `      ${c.dim((i === 0 ? '✦ ' : '  ') + l)}`);
}

/** A longer piece of text (a plan goal, the head's reasoning, a step's final answer) as an indented block. */
export function textBlock(text: string, indent = 6, max = 30): string[] {
  return limit(wrap(plainMd(text), bodyWidth(indent)), max).map((l) => ' '.repeat(indent) + l);
}

/** Terminal-friendly text: markdown links become their label, emphasis marks go. */
export const plainMd = (t: string) => t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1');
