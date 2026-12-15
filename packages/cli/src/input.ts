import { c, clip, cols, paintWith, currentTheme, vlen } from './ui.ts';

/** One row in a menu or in the live command list. */
export interface Item { value: string; label: string; hint?: string | undefined; /** a path or other completion: Enter fills it in instead of running it */ fill?: boolean | undefined }

export interface PromptOpts {
  /** Shown on the top edge of the box. */
  ctx(): string;
  /** Shown on the bottom edge. */
  hint(): string;
  placeholder?: string;
  /** Older lines, oldest first (↑ walks back through them). */
  history: string[];
  /** Rows for the live list under the box, for the line as typed so far. */
  suggest(line: string): Item[];
}

const out = process.stdout;
const tty = !!process.stdin.isTTY && !!out.isTTY;
let rawOn = false;
export function enterRaw() {
  if (!tty || rawOn) return;
  rawOn = true; process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdin.resume(); out.write('\x1b[?2004h');
}
export function leaveRaw() {
  if (!tty || !rawOn) return;
  rawOn = false; out.write('\x1b[?2004l\x1b[?25h'); process.stdin.setRawMode(false); process.stdin.pause();
}

interface Key { name: string; text?: string }
/** Split what the terminal sent into keys. Handles arrows, Home/End, Delete, Ctrl/Alt combinations and bracketed paste. */
export function* parseKeys(s: string): Generator<Key> {
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '\x1b') {
      if (s.startsWith('\x1b[200~', i)) {
        const end = s.indexOf('\x1b[201~', i);
        yield { name: 'paste', text: s.slice(i + 6, end < 0 ? s.length : end) };
        i = end < 0 ? s.length : end + 6; continue;
      }
      const m = /^\x1b\[([0-9;]*)([A-Za-z~])/.exec(s.slice(i, i + 16));
      if (m) {
        i += m[0].length;
        const p = m[1]!, k = m[2]!; const ctrl = /;[5-8]$/.test(p);
        if (k === 'A') yield { name: 'up' }; else if (k === 'B') yield { name: 'down' };
        else if (k === 'C') yield { name: ctrl ? 'word-right' : 'right' }; else if (k === 'D') yield { name: ctrl ? 'word-left' : 'left' };
        else if (k === 'H') yield { name: 'home' }; else if (k === 'F') yield { name: 'end' }; else if (k === 'Z') yield { name: 'shift-tab' };
        else if (k === '~') yield { name: p === '3' ? 'delete' : p === '1' || p === '7' ? 'home' : p === '4' || p === '8' ? 'end' : p === '5' ? 'pageup' : p === '6' ? 'pagedown' : 'other' };
        continue;
      }
      const o = /^\x1bO([A-Z])/.exec(s.slice(i, i + 3));
      if (o) { i += 3; yield { name: ({ A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' } as Record<string, string>)[o[1]!] ?? 'other' }; continue; }
      if (i + 1 < s.length) { yield { name: 'alt-' + s[i + 1] }; i += 2; continue; }
      yield { name: 'escape' }; i++; continue;
    }
    if (ch === '\r' || ch === '\n') { yield { name: 'enter' }; i++; if (ch === '\r' && s[i] === '\n') i++; continue; }
    if (ch === '\t') { yield { name: 'tab' }; i++; continue; }
    if (ch === '\x7f' || ch === '\b') { yield { name: 'backspace' }; i++; continue; }
    if (ch < ' ') { yield { name: 'ctrl-' + String.fromCharCode(ch.charCodeAt(0) + 96) }; i++; continue; }
    let j = i; while (j < s.length && s[j]! >= ' ' && s[j] !== '\x7f' && s[j] !== '\x1b') j++;
    yield { name: 'text', text: s.slice(i, j) }; i = j;
  }
}

const wordLeft = (b: string, cur: number) => { let i = cur; while (i > 0 && b[i - 1] === ' ') i--; while (i > 0 && b[i - 1] !== ' ') i--; return i; };
const wordRight = (b: string, cur: number) => { let i = cur; while (i < b.length && b[i] === ' ') i++; while (i < b.length && b[i] !== ' ') i++; return i; };
const MAX_LIST = 8;

/**
 * The input box: context on the top edge, hints on the bottom edge, a live command list underneath while you type "/".
 * "!" at the start switches the box to shell-command colours. Resolves with the line, "\x03" for Ctrl-C on an empty line,
 * "/menu" for Tab on an empty line, or null for Ctrl-D on an empty line.
 */
export function readLine(o: PromptOpts): Promise<string | null> {
  return new Promise((resolve) => {
    enterRaw(); out.write('\n');
    let buf = ''; let cur = 0; let hist = -1; let draft = ''; let sel = 0; let items: Item[] = []; let drawn = false; let dismissed = ''; let rowAt = 0; let frameH = 0;
    const shell = () => buf.startsWith('!');

    const render = (final = false) => {
      const W = cols() - 2; const t = currentTheme();
      const tone = shell() ? paintWith(t.warn) : c.accent;
      items = final || dismissed === buf ? [] : o.suggest(buf);
      if (sel >= items.length) sel = Math.max(0, items.length - 1);
      const ctx = clip(o.ctx(), W - 8); const hint = clip(o.hint(), Math.max(10, W - 12));
      const top = tone('╭─ ') + ctx + ' ' + tone('─'.repeat(Math.max(0, W - 5 - vlen(ctx))) + '╮');
      // The text wraps onto further rows inside the box instead of scrolling sideways.
      const vw = Math.max(8, W - 6);
      const nRows = Math.floor(buf.length / vw) + 1; const curAbs = Math.floor(cur / vw);
      const maxRows = Math.max(1, Math.min(8, (process.stdout.rows ?? 24) - 8));
      const first = Math.max(0, Math.min(curAbs - (maxRows - 1), nRows - maxRows));
      const rowsOut: string[] = [];
      for (let r = first; r < Math.min(nRows, first + maxRows); r++) {
        const seg = buf.slice(r * vw, (r + 1) * vw);
        const body = buf ? seg : c.dim(clip(o.placeholder ?? '', vw));
        const prefix = r === 0 ? tone(shell() ? '$ ' : '› ') : '  ';
        rowsOut.push(tone('│') + ' ' + prefix + body + ' '.repeat(Math.max(0, vw - vlen(buf ? seg : clip(o.placeholder ?? '', vw)))) + ' ' + tone('│'));
      }
      const bottom = tone('╰') + c.dim('─'.repeat(Math.max(0, W - 5 - vlen(hint)))) + ' ' + hint + ' ' + tone('─╯');
      const lines = [top, ...rowsOut, bottom];
      if (items.length) {
        const first2 = Math.min(Math.max(0, sel - Math.floor(MAX_LIST / 2)), Math.max(0, items.length - MAX_LIST));
        const wide = Math.min(22, Math.max(...items.map((i) => vlen(i.label))) + 2);
        for (let k = first2; k < Math.min(items.length, first2 + MAX_LIST); k++) {
          const it = items[k]!; const label = it.label + ' '.repeat(Math.max(0, wide - vlen(it.label)));
          lines.push(k === sel ? `  ${tone('▸')} ${c.b(tone(label))} ${it.hint ?? ''}` : `    ${label} ${c.dim(it.hint ?? '')}`);
        }
        if (items.length > MAX_LIST) lines.push(c.dim(`    ${items.length} matches · ↑↓ to see more`));
      }
      const col = 5 + (cur % vw); const curRow = 1 + (curAbs - first);   // row of the cursor inside the frame
      const up = lines.length - 1 - curRow;
      // Line wrap is off while the box is drawn, so it can never re-flow and leave stray pieces behind.
      out.write('\x1b[?7l' + (drawn ? (rowAt > 0 ? `\x1b[${rowAt}A` : '') + '\r' : '') + '\x1b[J' + lines.map((l) => clip(l, W + 1)).join('\n') + (up > 0 ? `\x1b[${up}A` : '') + `\x1b[${col}G` + '\x1b[?7h');
      rowAt = curRow; frameH = lines.length;
      drawn = true;
    };

    const finish = (value: string | null) => {
      process.stdin.off('data', onData); out.off('resize', onResize); clearTimeout(rt);
      render(true); const down = frameH - 1 - rowAt; out.write((down > 0 ? `\x1b[${down}B` : '') + '\r\n');
      leaveRaw(); resolve(value);
    };
    const changed = () => { hist = -1; sel = 0; dismissed = ''; };
    const insert = (s: string) => { const t = s.replace(/[\r\n]+/g, ' '); buf = buf.slice(0, cur) + t + buf.slice(cur); cur += t.length; changed(); };

    const handle = (k: Key): boolean => {
      switch (k.name) {
        case 'text': case 'paste': insert(k.text ?? ''); return false;
        case 'backspace': if (cur > 0) { buf = buf.slice(0, cur - 1) + buf.slice(cur); cur--; changed(); } return false;
        case 'delete': case 'ctrl-d':
          if (k.name === 'ctrl-d' && !buf) { finish(null); return true; }
          if (cur < buf.length) { buf = buf.slice(0, cur) + buf.slice(cur + 1); changed(); } return false;
        case 'left': case 'ctrl-b': cur = Math.max(0, cur - 1); return false;
        case 'right': case 'ctrl-f': cur = Math.min(buf.length, cur + 1); return false;
        case 'home': case 'ctrl-a': cur = 0; return false;
        case 'end': case 'ctrl-e': cur = buf.length; return false;
        case 'word-left': case 'alt-b': cur = wordLeft(buf, cur); return false;
        case 'word-right': case 'alt-f': cur = wordRight(buf, cur); return false;
        case 'ctrl-u': buf = buf.slice(cur); cur = 0; changed(); return false;
        case 'ctrl-k': buf = buf.slice(0, cur); changed(); return false;
        case 'ctrl-w': { const i = wordLeft(buf, cur); buf = buf.slice(0, i) + buf.slice(cur); cur = i; changed(); return false; }
        case 'ctrl-l': out.write('\x1b[2J\x1b[H'); drawn = false; rowAt = 0; return false;
        case 'escape': if (items.length) dismissed = buf; else if (buf) { buf = ''; cur = 0; changed(); } return false;
        case 'ctrl-c': if (buf) { buf = ''; cur = 0; changed(); return false; } finish('\x03'); return true;
        case 'up':
          if (items.length) { sel = (sel - 1 + items.length) % items.length; return false; }
          if (o.history.length) { if (hist === -1) { draft = buf; hist = o.history.length - 1; } else hist = Math.max(0, hist - 1); buf = o.history[hist]!; cur = buf.length; dismissed = buf; }
          return false;
        case 'down':
          if (items.length) { sel = (sel + 1) % items.length; return false; }
          if (hist >= 0) { hist++; if (hist >= o.history.length) { hist = -1; buf = draft; } else buf = o.history[hist]!; cur = buf.length; dismissed = buf; }
          return false;
        case 'tab': {
          if (items.length) { const it = items[sel]!; buf = it.value + (it.fill ? '' : ' '); cur = buf.length; hist = -1; sel = 0; dismissed = ''; return false; }
          if (!buf) { finish('/menu'); return true; }
          return false;
        }
        case 'enter': {
          if (!buf.trim()) return false;           // an empty line does nothing (no blank box left behind)
          if (items.length) {
            const it = items[sel]!;
            if (it.fill && buf !== it.value) { buf = it.value; cur = buf.length; sel = 0; dismissed = ''; return false; }
            if (!it.fill && buf.startsWith('/') && !buf.includes(' ')) buf = it.value;
          }
          finish(buf); return true;
        }
        default: return false;
      }
    };
    const onData = (d: string) => { for (const k of parseKeys(d)) if (handle(k)) return; render(); };
    let rt: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { out.write('\x1b[2J\x1b[H'); drawn = false; rowAt = 0; render(); }, 40); };
    process.stdin.on('data', onData); out.on('resize', onResize);
    render();
  });
}

export interface SelectOpts { initial?: string; /** called as the highlight moves (the theme picker previews colours this way) */ onMove?: (value: string) => void; footer?: string }
/** An arrow-key menu. Resolves with the chosen value, or undefined if cancelled (Esc, Ctrl-C). Long lists can be filtered by typing. */
export function select(title: string, all: Item[], o: SelectOpts = {}): Promise<string | undefined> {
  return new Promise((resolve) => {
    enterRaw(); out.write('\x1b[?25l');
    let q = ''; let sel = Math.max(0, all.findIndex((i) => i.value === o.initial)); let drawn = 0;
    const filterable = all.length > 9;
    const list = () => (q ? all.filter((i) => (i.label + ' ' + (i.hint ?? '')).toLowerCase().includes(q.toLowerCase())) : all);
    const render = () => {
      const l = list(); if (sel >= l.length) sel = Math.max(0, l.length - 1);
      const max = Math.min(10, Math.max(4, (process.stdout.rows ?? 24) - 8));
      const first = Math.min(Math.max(0, sel - Math.floor(max / 2)), Math.max(0, l.length - max));
      const wide = Math.min(30, Math.max(4, ...l.map((i) => vlen(i.label))) + 2);
      const lines = ['', '  ' + c.b(title) + (q ? c.dim('   filter: ') + q : '')];
      if (!l.length) lines.push(c.dim('    nothing matches'));
      for (let k = first; k < Math.min(l.length, first + max); k++) {
        const it = l[k]!; const label = it.label + ' '.repeat(Math.max(0, wide - vlen(it.label)));
        lines.push(k === sel ? `  ${c.accent('▸')} ${c.b(c.accent(label))} ${it.hint ?? ''}` : `    ${label} ${c.dim(it.hint ?? '')}`);
      }
      if (l.length > max) lines.push(c.dim(`    ${l.length} items · ↑↓ to scroll`));
      lines.push('', c.dim('  ' + (o.footer ?? `↑↓ move · Enter choose · Esc cancel${filterable ? ' · type to filter' : ''}${all.length <= 9 ? ' · 1-' + all.length + ' to pick' : ''}`)));
      const W = cols() - 1;
      out.write('\x1b[?7l' + (drawn ? `\x1b[${drawn - 1}A\r` : '') + '\x1b[J' + lines.map((x) => clip(x, W)).join('\n') + '\x1b[?7h');
      drawn = lines.length;
    };
    let rt: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { out.write('\x1b[2J\x1b[H'); drawn = 0; render(); }, 40); };
    const done = (v: string | undefined) => {
      process.stdin.off('data', onData); out.off('resize', onResize); clearTimeout(rt);
      out.write((drawn ? `\x1b[${drawn - 1}A\r` : '') + '\x1b[J\x1b[?25h');
      leaveRaw(); resolve(v);
    };
    const moved = () => { const v = list()[sel]?.value; if (v !== undefined) o.onMove?.(v); };
    const onData = (d: string) => {
      for (const k of parseKeys(d)) {
        const l = list();
        if (k.name === 'up') { sel = (sel - 1 + l.length) % Math.max(1, l.length); moved(); }
        else if (k.name === 'down') { sel = (sel + 1) % Math.max(1, l.length); moved(); }
        else if (k.name === 'home') { sel = 0; moved(); } else if (k.name === 'end') { sel = Math.max(0, l.length - 1); moved(); }
        else if (k.name === 'pageup') { sel = Math.max(0, sel - 5); moved(); } else if (k.name === 'pagedown') { sel = Math.min(l.length - 1, sel + 5); moved(); }
        else if (k.name === 'enter') { done(l[sel]?.value); return; }
        else if (k.name === 'escape' || k.name === 'ctrl-c') { done(undefined); return; }
        else if (k.name === 'backspace' && q) { q = q.slice(0, -1); sel = 0; }
        else if (k.name === 'text' && k.text) {
          if (!filterable && /^[1-9]$/.test(k.text) && l[Number(k.text) - 1]) { done(l[Number(k.text) - 1]!.value); return; }
          if (filterable) { q += k.text; sel = 0; }
        }
      }
      render();
    };
    process.stdin.on('data', onData); out.on('resize', onResize);
    render(); moved();
  });
}

/** While a run is going: stay in raw mode (nothing is echoed) and call `onInterrupt` on Ctrl-C. Returns the function that undoes it. */
export function guard(onInterrupt: () => void): () => void {
  if (!tty) return () => {};
  enterRaw();
  const h = (d: string) => { if (d.includes('\x03')) onInterrupt(); };
  process.stdin.on('data', h);
  return () => { process.stdin.off('data', h); leaveRaw(); };
}
export const isTty = () => tty;
