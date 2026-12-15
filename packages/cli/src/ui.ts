// Terminal look and feel: palette, logo, boxes, and a live status line. Plain text when output is not a terminal.
const tty = !!process.stdout.isTTY;
const useColor = tty && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const trueColor = /truecolor|24bit/i.test(process.env.COLORTERM ?? '');
export const cols = () => process.stdout.columns || 80;

import { resolveTheme, type Theme } from '@tandemrun/core';

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const to256 = ([r, g, b]: [number, number, number]) => 16 + 36 * Math.round(r / 255 * 5) + 6 * Math.round(g / 255 * 5) + Math.round(b / 255 * 5);
/** A colour as the number part of an escape code. "#rrggbb" is a fixed colour; "94" and the like are the terminal's own palette. */
const fgCode = (v: string) => { if (!v.startsWith('#')) return v; const x = rgb(v); return trueColor ? `38;2;${x[0]};${x[1]};${x[2]}` : `38;5;${to256(x)}`; };
const bgCode = (v: string) => { if (!v.startsWith('#')) return String(Number(v) + 10); const x = rgb(v); return trueColor ? `48;2;${x[0]};${x[1]};${x[2]}` : `48;5;${to256(x)}`; };
const paintOf = (get: () => string) => (s: string) => (useColor ? `\x1b[${fgCode(get())}m${s}\x1b[39m` : s);
const attr = (on: number, off: number) => (s: string) => (useColor ? `\x1b[${on}m${s}\x1b[${off}m` : s);

// ---- theme: every colour below is read at the moment it is used, so changing the theme (the setup wizard) takes effect at once
let T: Theme = resolveTheme('tandem');
export const setTheme = (setting: string) => { T = resolveTheme(setting); };
export const currentTheme = () => T;
export const c = {
  dim: attr(2, 22), b: attr(1, 22), inv: attr(7, 27),
  ok: paintOf(() => T.good), bad: paintOf(() => T.bad), warn: paintOf(() => T.warn), accent: paintOf(() => T.accent), gray: paintOf(() => T.gray),
};
export const paintWith = (v: string) => paintOf(() => v);
/** A colour per agent ("agy:3" and "agy" look the same). */
export const agentHex = (name: string) => { const k = name.split(':')[0]!.trim(); return k === 'claude' ? T.claude : k === 'codex' ? T.codex : k === 'agy' ? T.agy : T.gray; };
export const agentc = (name: string) => paintOf(() => agentHex(name))(name);

export const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
export const vlen = (s: string) => [...strip(s)].length;
export const clip = (s: string, n: number) => (vlen(s) <= n ? s : [...strip(s)].slice(0, Math.max(0, n - 1)).join('') + '…');
export const tilde = (p: string) => { const h = process.env.HOME; return h && p.startsWith(h) ? '~' + p.slice(h.length) : p; };

/** A rounded box. `title` sits in the top edge. Content lines may contain colours. */
export function box(lines: string[], opts: { title?: string; width?: number; tone?: (s: string) => string } = {}): string {
  const tone = opts.tone ?? c.gray;
  const width = Math.min(opts.width ?? cols() - 2, cols() - 1);
  const inner = width - 4;
  const title = opts.title ? ` ${opts.title} ` : '';
  const top = tone('╭─') + title + tone('─'.repeat(Math.max(0, width - 3 - vlen(title))) + '╮');
  const rows = lines.map((l) => { const t = clip(l, inner); return tone('│') + ' ' + t + ' '.repeat(Math.max(0, inner - vlen(t))) + ' ' + tone('│'); });
  return [top, ...rows, tone('╰' + '─'.repeat(width - 2) + '╯')].join('\n');
}
export const rule = (label = '') => { const l = label ? ` ${label} ` : ''; return c.dim('─' + l) + c.dim('─'.repeat(Math.max(0, cols() - 2 - vlen(l)))); };

const BIG = [
  "████████╗ █████╗ ███╗   ██╗██████╗ ███████╗███╗   ███╗██████╗ ██╗   ██╗███╗   ██╗",
  "╚══██╔══╝██╔══██╗████╗  ██║██╔══██╗██╔════╝████╗ ████║██╔══██╗██║   ██║████╗  ██║",
  "   ██║   ███████║██╔██╗ ██║██║  ██║█████╗  ██╔████╔██║██████╔╝██║   ██║██╔██╗ ██║",
  "   ██║   ██╔══██║██║╚██╗██║██║  ██║██╔══╝  ██║╚██╔╝██║██╔══██╗██║   ██║██║╚██╗██║",
  "   ██║   ██║  ██║██║ ╚████║██████╔╝███████╗██║ ╚═╝ ██║██║  ██║╚██████╔╝██║ ╚████║",
  "   ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═══╝╚═════╝ ╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝",
];
const SMALL = [
  "▐          ▌                ",
  "▜▀ ▝▀▖▛▀▖▞▀▌▞▀▖▛▚▀▖▙▀▖▌ ▌▛▀▖",
  "▐ ▖▞▀▌▌ ▌▌ ▌▛▀ ▌▐ ▌▌  ▌ ▌▌ ▌",
  " ▀ ▝▀▘▘ ▘▝▀▘▝▀▘▘▝ ▘▘  ▝▀▘▘ ▘",
];
/** The gradient wordmark. Box-drawing shadows are drawn darker for depth. With the terminal's own colours it uses two of them instead of a gradient. */
export function logo(): string {
  const art = cols() >= 84 ? BIG : SMALL;
  const w = Math.max(...art.map((l) => l.length));
  const hexMix = (t: number) => { const f = rgb(T.from), e = rgb(T.to); return '#' + [0, 1, 2].map((i) => Math.round(f[i]! + (e[i]! - f[i]!) * t).toString(16).padStart(2, '0')).join(''); };
  const solid = /[█▐▌▀▄▛▜▙▟▞▝▘▖▗]/;
  return art.map((line) => [...line].map((ch, x) => {
    if (ch === ' ') return ch;
    const fillColor = T.ansi ? (x < w / 2 ? T.from : T.to) : hexMix(x / w);
    const shadow = T.ansi ? T.gray : hexMix(0.0);
    return solid.test(ch) ? paintWith(fillColor)(ch) : c.dim(paintWith(shadow)(ch));
  }).join('')).map((l) => '  ' + l).join('\n');
}

/** The two overlapping rings, drawn with half blocks (neofetch style). Returns the rows; each is `width` columns wide. */
export function mark(width = 30, rows = 8): string[] {
  const H = rows * 2; const R = Math.min(H / 2 - 0.6, width / 3.2); const cxA = width / 2 - R * 0.62, cxB = width / 2 + R * 0.62, cy = H / 2;
  const A = T.accent, B = T.ansi ? '97' : '#f1f1f4', AB = T.ansi ? '96' : '#ffffff';
  const px = (x: number, y: number): string | null => {
    const inA = Math.abs(Math.hypot(x + 0.5 - cxA, y + 0.5 - cy) - R) < 1.15, inB = Math.abs(Math.hypot(x + 0.5 - cxB, y + 0.5 - cy) - R) < 1.15;
    return inA && inB ? AB : inB ? B : inA ? A : null;
  };
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let x = 0; x < width; x++) {
      const top = px(x, r * 2), bot = px(x, r * 2 + 1);
      if (!top && !bot) line += ' ';
      else if (!useColor) line += top && bot ? '█' : top ? '▀' : '▄';
      else if (top && bot && top === bot) line += `\x1b[${fgCode(top)}m█\x1b[39m`;
      else if (top && bot) line += `\x1b[${fgCode(top)};${bgCode(bot)}m▀\x1b[39;49m`;
      else if (top) line += `\x1b[${fgCode(top)}m▀\x1b[39m`;
      else line += `\x1b[${fgCode(bot!)}m▄\x1b[39m`;
    }
    out.push(line);
  }
  return out;
}
/** A strip of the theme's colours, like the colour blocks neofetch prints. */
export const swatches = () => [T.accent, T.good, T.warn, T.bad, T.claude, T.codex, T.agy, T.gray].map((v) => paintWith(v)('███')).join(' ');

// ---- live region: a few lines at the bottom that repaint in place while log lines scroll above them
const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let text: (() => string | string[]) | null = null; let timer: ReturnType<typeof setInterval> | undefined; let frame = 0; let shown = 0;
export const frameNo = () => frame;
export const spinner = () => c.accent(FRAMES[frame % FRAMES.length]!);
const wipe = () => { if (shown) { process.stdout.write((shown > 1 ? `\x1b[${shown - 1}A` : '') + '\r\x1b[J'); shown = 0; } };
const draw = () => {
  if (!timer || !text) return;
  const v = text(); const rows = (Array.isArray(v) ? v : [v]).map((r) => clip(r, cols() - 1));
  wipe(); process.stdout.write(rows.join('\n')); shown = rows.length;
};
/** Print a line without tearing the live region. */
export const out = (s = '') => { wipe(); console.log(s); draw(); };
export const spin = {
  set(t: string | string[] | (() => string | string[])) {
    text = typeof t === 'function' ? t : () => t;
    if (!tty) return;
    if (!timer) { timer = setInterval(() => { frame++; draw(); }, 90); timer.unref(); }
    draw();
  },
  stop() { if (timer) { wipe(); clearInterval(timer); timer = undefined; } text = null; },
};

/** Inside the interactive session, hints that say "tandemrun config …" should say "/config …": rewrite them as they are printed. */
const fixHints = (s: string) => s
  .replace(/tandemrun run "[^"]*"/g, 'type your request')
  .replace(/\btandemrun (config|merge|show|runs|doctor|calibrate|ui|preset|presets|agent|agents|service|web|init|scores|pool|ping)\b/g, '/$1');
/** In the session, "tandemrun merge x" reads "/merge x". Use on text that is measured (boxes) before it is printed. */
export const hints = (s: string) => (process.env.TANDEMRUN_SHELL ? fixHints(s) : s);
export function sessionHints() {
  process.env.TANDEMRUN_SHELL = '1';
  for (const k of ['log', 'error', 'warn'] as const) {
    const orig = console[k].bind(console);
    console[k] = (...a: unknown[]) => orig(...a.map((x) => (typeof x === 'string' ? fixHints(x) : x)));
  }
}
