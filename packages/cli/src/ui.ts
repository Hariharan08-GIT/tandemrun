// Terminal look and feel: palette, logo, boxes, and a live status line. Plain text when output is not a terminal.
const tty = !!process.stdout.isTTY;
const useColor = tty && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const trueColor = /truecolor|24bit/i.test(process.env.COLORTERM ?? '');
export const cols = () => process.stdout.columns || 80;

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const to256 = ([r, g, b]: [number, number, number]) => 16 + 36 * Math.round(r / 255 * 5) + 6 * Math.round(g / 255 * 5) + Math.round(b / 255 * 5);
const fgCode = (hex: string) => { const v = rgb(hex); return trueColor ? `38;2;${v[0]};${v[1]};${v[2]}` : `38;5;${to256(v)}`; };
const paint = (hex: string) => (s: string) => (useColor ? `\x1b[${fgCode(hex)}m${s}\x1b[39m` : s);
const attr = (on: number, off: number) => (s: string) => (useColor ? `\x1b[${on}m${s}\x1b[${off}m` : s);

export const PALETTE = { ember: '#ff8a3d', good: '#5fd39a', bad: '#ff6b6b', warn: '#f5b942', gray: '#8a8a94', claude: '#f08c68', codex: '#5fb4ff', agy: '#b69bff' };
export const c = {
  dim: attr(2, 22), b: attr(1, 22),
  ok: paint(PALETTE.good), bad: paint(PALETTE.bad), warn: paint(PALETTE.warn), accent: paint(PALETTE.ember), gray: paint(PALETTE.gray),
};
/** A colour per agent ("agy:3" and "agy" look the same). */
export const agentc = (name: string) => paint((PALETTE as Record<string, string>)[name.split(':')[0]!.trim()] ?? PALETTE.gray)(name);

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
/** The ember gradient wordmark. Box-drawing shadows are drawn darker for depth. */
export function logo(): string {
  const art = cols() >= 84 ? BIG : SMALL;
  const w = Math.max(...art.map((l) => l.length));
  const from = rgb('#ff7a2e'), to = rgb('#ffd08a');
  return art.map((line) => [...line].map((ch, x) => {
    if (ch === ' ') return ch;
    const t = x / w;
    const [r, g, b] = [0, 1, 2].map((i) => Math.round(from[i]! + (to[i]! - from[i]!) * t));
    const hex = '#' + [r, g, b].map((n) => n!.toString(16).padStart(2, '0')).join('');
    return /[█▐▌▀▄▛▜▙▟▞▝▘▖▗]/.test(ch) ? paint(hex)(ch) : paint('#7a3f1c')(ch);
  }).join('')).map((l) => '  ' + l).join('\n');
}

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
