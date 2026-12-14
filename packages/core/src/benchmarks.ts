import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { AccessMode } from './types.ts';

const execFileP = promisify(execFile);

export type Skill = 'code' | 'bugfix' | 'research' | 'review';
export const SKILLS: Skill[] = ['code', 'bugfix', 'research', 'review'];

export interface BenchTask {
  id: string;
  skill: Skill;
  title: string;
  mode: AccessMode;
  /** Included in the quick calibration (one per skill). */
  quick: boolean;
  files: Record<string, string>;
  prompt: string;
  /** Score the outcome. Deterministic: hidden tests or known-answer matching, never an LLM judge. */
  score(ctx: { dir: string; answer: string }): Promise<{ score: number; detail: string }>;
  /** A known-correct solution (files to overlay). Used by tests to prove the benchmark is solvable. */
  reference?: Record<string, string>;
}

export function writeFiles(dir: string, files: Record<string, string>) {
  for (const [name, body] of Object.entries(files)) {
    const p = join(dir, name);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
}

/** Run held-out checks (written only after the agent finished, so it cannot read them). */
async function hidden(dir: string, source: string): Promise<{ score: number; detail: string }> {
  writeFileSync(join(dir, '.tandemrun-check.js'), source);
  try {
    const { stdout } = await execFileP(process.execPath, ['.tandemrun-check.js'], { cwd: dir, timeout: 20_000 });
    const last = stdout.trim().split('\n').pop() ?? '';
    const r = JSON.parse(last) as { passed: number; total: number; failed?: string[] };
    return { score: r.total ? r.passed / r.total : 0, detail: `${r.passed}/${r.total} hidden checks passed${r.failed?.length ? ` (failed: ${r.failed.slice(0, 4).join('; ')})` : ''}` };
  } catch (e) {
    return { score: 0, detail: 'solution crashed or timed out: ' + String((e as Error).message).split('\n')[0]!.slice(0, 120) };
  }
}

/** Harness shared by all hidden check files. `cases` is an array of [name, fn]; fn throws on failure. */
const HARNESS = `
const assert = require('node:assert');
const cases = [];
const t = (name, fn) => cases.push([name, fn]);
const throwsType = (fn, E) => assert.throws(fn, (e) => e instanceof E);
process.on('exit', () => {});
function finish() {
  let passed = 0; const failed = [];
  for (const [name, fn] of cases) { try { fn(); passed++; } catch (e) { failed.push(name); } }
  console.log(JSON.stringify({ passed, total: cases.length, failed }));
}
`;
const check = (body: string) => `${HARNESS}\n${body}\nfinish();\n`;

const has = (answer: string, re: RegExp) => re.test(answer);

// ---------------------------------------------------------------- code: roman
const ROMAN_SPEC = `# roman.js
Export (CommonJS) two functions: toRoman(n) and fromRoman(s).

toRoman(n)
- n must be an integer from 1 to 3999. Return the canonical Roman numeral (subtractive notation: IV, IX, XL, XC, CD, CM).
- Throw RangeError if n is an integer outside 1..3999.
- Throw TypeError if n is not an integer (e.g. 1.5, "5", NaN).

fromRoman(s)
- s must be a non-empty string of canonical uppercase Roman numerals. Return the number.
- Throw TypeError if s is not a string or is empty.
- Throw SyntaxError if s is not a canonical numeral (e.g. "IIII", "VX", "IC").
`;
const ROMAN_REF = `const T = [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']];
function toRoman(n) {
  if (!Number.isInteger(n)) throw new TypeError('integer required');
  if (n < 1 || n > 3999) throw new RangeError('out of range');
  let out = ''; for (const [v, s] of T) while (n >= v) { out += s; n -= v; } return out;
}
function fromRoman(s) {
  if (typeof s !== 'string' || s === '') throw new TypeError('non-empty string required');
  let i = 0, n = 0;
  for (const [v, sym] of T) while (s.startsWith(sym, i)) { n += v; i += sym.length; }
  if (i !== s.length || toRoman(n) !== s) throw new SyntaxError('not canonical');
  return n;
}
module.exports = { toRoman, fromRoman };`;

// ---------------------------------------------------------------- code: intervals
const INTERVALS_SPEC = `# intervals.js
Export (CommonJS) mergeIntervals(intervals).
- intervals is an array of [start, end] number pairs, in any order.
- Return a NEW array of merged intervals sorted by start. Intervals that overlap OR touch (e.g. [1,4] and [4,5]) are merged.
- Never mutate the input (neither the outer array nor the pairs).
- Throw RangeError if any pair has start > end.
- An empty input returns [].
`;
const INTERVALS_REF = `function mergeIntervals(intervals) {
  for (const [a, b] of intervals) if (a > b) throw new RangeError('start > end');
  const s = intervals.map((p) => [p[0], p[1]]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const p of s) { const last = out[out.length - 1]; if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]); else out.push(p); }
  return out;
}
module.exports = { mergeIntervals };`;

// ---------------------------------------------------------------- bugfix: paginate
const PAGINATE_BUGGY = `// paginate(items, page, pageSize) -> { items, page, pageSize, totalPages, hasNext }
// page is 1-based. Must not reorder or mutate the input array.
function paginate(items, page, pageSize) {
  const sorted = items.sort();
  const start = page * pageSize;
  const totalPages = Math.floor(items.length / pageSize);
  return { items: sorted.slice(start, start + pageSize), page, pageSize, totalPages, hasNext: page < totalPages };
}
module.exports = { paginate };
`;
const PAGINATE_FIXED = `function paginate(items, page, pageSize) {
  const start = (page - 1) * pageSize;
  const totalPages = Math.ceil(items.length / pageSize);
  return { items: items.slice(start, start + pageSize), page, pageSize, totalPages, hasNext: page < totalPages };
}
module.exports = { paginate };
`;

// ---------------------------------------------------------------- research
const CONFIG_FILES = {
  'README.md': '# Billing service\n\nCustomers get a 7 day grace period before their account is suspended for non-payment.\n',
  'src/constants.js': '// legacy defaults, kept for old integrations. No longer used by billing.\nexports.DEFAULT_GRACE_DAYS = 7;\nexports.CURRENCY = "USD";\n',
  'src/env.js': 'const parsed = parseInt(process.env.GRACE_DAYS, 10);\nexports.GRACE_DAYS = Number.isFinite(parsed) ? parsed : 5;\nexports.REGION = process.env.REGION || "eu";\n',
  'src/billing.js': 'const { GRACE_DAYS } = require("./env");\nfunction suspendAfter(dueDate) {\n  const d = new Date(dueDate);\n  d.setDate(d.getDate() + GRACE_DAYS);\n  return d;\n}\nmodule.exports = { suspendAfter };\n',
};
const CHAIN_FILES = {
  'src/server.js': 'const { handleSignup } = require("./handlers");\nconst { handleHealth } = require("./health");\napp.post("/signup", handleSignup);\napp.get("/health", handleHealth);\n',
  'src/handlers.js': 'const { createUser } = require("./users");\nconst { logEvent } = require("./audit");\nasync function handleSignup(req, res) {\n  const user = await createUser(req.body);\n  logEvent("signup", user.id);\n  res.status(201).json(user);\n}\nmodule.exports = { handleSignup };\n',
  'src/users.js': 'const db = require("./db");\nconst { notifyUser } = require("./notify");\nasync function createUser(data) {\n  const user = await db.insert("users", data);\n  await notifyUser(user);\n  return user;\n}\nmodule.exports = { createUser };\n',
  'src/notify.js': 'const { sendEmail } = require("./email");\nconst { sendSms } = require("./sms");\nasync function notifyUser(user) {\n  return sendEmail(user.email, "Welcome!");\n}\nasync function notifyAdmin(msg) {\n  return sendSms(process.env.ADMIN_PHONE, msg);\n}\nmodule.exports = { notifyUser, notifyAdmin };\n',
  'src/audit.js': 'const { notifyAdmin } = require("./notify");\nfunction logEvent(kind, id) {\n  if (kind === "fraud") notifyAdmin("fraud " + id);\n  console.log(kind, id);\n}\nmodule.exports = { logEvent };\n',
  'src/email.js': 'async function sendEmail(to, body) { /* smtp */ }\nmodule.exports = { sendEmail };\n',
  'src/sms.js': 'async function sendSms(to, body) { /* sms gateway */ }\nmodule.exports = { sendSms };\n',
  'src/health.js': 'function handleHealth(req, res) { res.send("ok"); }\nmodule.exports = { handleHealth };\n',
  'src/db.js': 'module.exports = { insert: async (t, d) => ({ id: 1, ...d }) };\n',
};

// ---------------------------------------------------------------- review
const REVIEW_BUG_DIFF = `--- a/stats.js
+++ b/stats.js
@@ -1,3 +1,7 @@
 function sum(xs) { return xs.reduce((a, b) => a + b, 0); }
+function average(xs) {
+  if (xs.length === 0) return 0;
+  return sum(xs) / (xs.length - 1);
+}
--- a/stats.test.js
+++ b/stats.test.js
@@ -2,1 +2,2 @@
 assert.strictEqual(sum([1, 2, 3]), 6);
+assert.strictEqual(average([2, 4, 6]), 4);
`;
const REVIEW_CLEAN_DIFF = `--- a/num.js
+++ b/num.js
@@ -1,2 +1,6 @@
 function double(n) { return n * 2; }
+function clamp(n, min, max) {
+  if (min > max) throw new RangeError('min must be <= max');
+  return Math.min(Math.max(n, min), max);
+}
--- a/num.test.js
+++ b/num.test.js
@@ -1,2 +1,6 @@
 assert.strictEqual(double(2), 4);
+assert.strictEqual(clamp(5, 0, 3), 3);
+assert.strictEqual(clamp(-1, 0, 3), 0);
+assert.strictEqual(clamp(2, 0, 3), 2);
+assert.throws(() => clamp(1, 3, 0), RangeError);
`;
const REVIEW_PROMPT = (file: string) => `Review the change in ${file} (a unified diff of a small JavaScript change). Do not modify any files. Your reply MUST start with APPROVE or REQUEST_CHANGES on the first line, then explain briefly.`;


// ---------------------------------------------------------------- hard: calculator
const CALC_SPEC = `# calc.js
Export (CommonJS) evaluate(expr) -> number.

Grammar: numbers (integers or decimals such as 1.5), the operators + - * / ^, parentheses, and spaces anywhere between tokens.
Precedence, highest first:
  1. ^   right-associative:            2^3^2 is 2^(3^2) = 512
  2. unary minus (can repeat):         --3 is 3.  It binds LOWER than ^, so -2^2 is -4 while (-2)^2 is 4.
                                       The exponent may itself be negative: 2^-1 is 0.5.  It may follow an operator: 2*-3 is -6.
  3. * and /   left-associative:       8/4/2 is 1
  4. + and -   left-associative:       3-2-1 is 0
Errors: throw SyntaxError for malformed input (empty, unbalanced parentheses, a missing operand or operator, two numbers in a row like "2 3",
any invalid character). Throw RangeError on division by zero.
`;
const CALC_REF = `function evaluate(src) {
  if (typeof src !== 'string') throw new SyntaxError('string required');
  const toks = []; const re = /\\s*(\\d+(?:\\.\\d+)?|[-+*\\/^()]|\\S)/y; let pos = 0;
  for (;;) { re.lastIndex = pos; const m = re.exec(src); if (!m) break; toks.push(m[1]); pos = re.lastIndex; }
  if (src.slice(pos).trim() !== '') throw new SyntaxError('bad input');
  if (!toks.length) throw new SyntaxError('empty');
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { const o = next(); const r = term(); v = o === '+' ? v + r : v - r; } return v; }
  function term() { let v = unary(); while (peek() === '*' || peek() === '/') { const o = next(); const r = unary(); if (o === '/') { if (r === 0) throw new RangeError('division by zero'); v = v / r; } else v = v * r; } return v; }
  function unary() { if (peek() === '-') { next(); return -unary(); } return power(); }
  function power() { const b = atom(); if (peek() === '^') { next(); return Math.pow(b, unary()); } return b; }
  function atom() {
    const t = next();
    if (t === undefined) throw new SyntaxError('unexpected end');
    if (t === '(') { const v = expr(); if (next() !== ')') throw new SyntaxError('missing )'); return v; }
    if (/^\\d/.test(t)) return parseFloat(t);
    throw new SyntaxError('unexpected ' + t);
  }
  const v = expr();
  if (i < toks.length) throw new SyntaxError('unexpected ' + toks[i]);
  return v;
}
module.exports = { evaluate };`;

// ---------------------------------------------------------------- hard: dates
const DATES_BUGGY = `// Date helpers. All maths is in UTC.
//
// isLeapYear(y): true for years divisible by 4, EXCEPT century years, which must be divisible by 400 (1900 is not a leap year, 2000 is).
// addMonths(date, n): returns a NEW Date n months later (n may be negative) at the same time of day. If the target month is shorter,
//   clamp to its last day (Jan 31 + 1 month = Feb 28, or Feb 29 in a leap year). Never mutate the argument.
// daysBetween(a, b): the number of calendar days from a to b (UTC dates, time of day ignored). Negative if b is before a.
function isLeapYear(y) { return y % 4 === 0; }
function addMonths(date, n) { const d = date; d.setUTCMonth(d.getUTCMonth() + n); return d; }
function daysBetween(a, b) { return Math.floor((b - a) / 86400000); }
module.exports = { isLeapYear, addMonths, daysBetween };
`;
const DATES_FIXED = `function isLeapYear(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
function addMonths(date, n) {
  const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + n;
  const y = Math.floor(total / 12), m = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = new Date(date.getTime());
  d.setUTCDate(1); d.setUTCFullYear(y, m, Math.min(date.getUTCDate(), last));
  return d;
}
function daysBetween(a, b) {
  const u = (x) => Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  return Math.round((u(b) - u(a)) / 86400000);
}
module.exports = { isLeapYear, addMonths, daysBetween };`;

// ---------------------------------------------------------------- hard: research (override chain)
const RETRY_FILES = {
  'README.md': '# http-client\n\nRetries use exponential backoff: the delay doubles on every attempt, up to 10 seconds.\n',
  'src/config/defaults.js': 'module.exports = { BASE_DELAY_MS: 200, FACTOR: 3, MAX_DELAY_MS: 5000, MAX_RETRIES: 5 };\n',
  'src/config/prod.js': 'const defaults = require("./defaults");\nmodule.exports = { ...defaults, FACTOR: 2, MAX_DELAY_MS: 3000 };\n',
  'src/config/index.js': 'const defaults = require("./defaults");\nconst prod = require("./prod");\nmodule.exports = process.env.NODE_ENV === "production" ? prod : defaults;\n',
  'src/retry.js': 'const cfg = require("./config");\n// attempt is zero-based: the first retry is attempt 0\nfunction delayFor(attempt) {\n  return Math.min(cfg.MAX_DELAY_MS, cfg.BASE_DELAY_MS * cfg.FACTOR ** attempt);\n}\nmodule.exports = { delayFor };\n',
};

// ---------------------------------------------------------------- hard: subtle review
const REVIEW_SUBTLE_DIFF = `--- a/stats.js
+++ b/stats.js
@@ -1,3 +1,8 @@
 function sum(xs) { return xs.reduce((a, b) => a + b, 0); }
+function median(xs) {
+  const s = xs.sort();
+  const mid = Math.floor(s.length / 2);
+  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
+}
--- a/stats.test.js
+++ b/stats.test.js
@@ -2,1 +2,3 @@
 assert.strictEqual(sum([1, 2, 3]), 6);
+assert.strictEqual(median([3, 1, 2]), 2);
+assert.strictEqual(median([4, 1, 3, 2]), 2.5);
`;

export const BENCHMARKS: BenchTask[] = [
  {
    id: 'code-roman', skill: 'code', title: 'Implement Roman numerals from a spec', mode: 'write', quick: true,
    files: {
      'SPEC.md': ROMAN_SPEC,
      'roman.js': "module.exports = { toRoman() { throw new Error('not implemented'); }, fromRoman() { throw new Error('not implemented'); } };\n",
      'roman.test.js': "const assert = require('node:assert'); const { toRoman, fromRoman } = require('./roman');\nassert.strictEqual(toRoman(4), 'IV'); assert.strictEqual(toRoman(1994), 'MCMXCIV'); assert.strictEqual(fromRoman('IX'), 9);\nconsole.log('ok');\n",
    },
    prompt: 'Implement roman.js exactly as described in SPEC.md, including every error case. Run roman.test.js if you can.',
    reference: { 'roman.js': ROMAN_REF },
    score: ({ dir }) => hidden(dir, check(`
const { toRoman, fromRoman } = require('./roman');
t('toRoman(1)', () => assert.strictEqual(toRoman(1), 'I'));
t('toRoman(4)', () => assert.strictEqual(toRoman(4), 'IV'));
t('toRoman(1994)', () => assert.strictEqual(toRoman(1994), 'MCMXCIV'));
t('toRoman(3999)', () => assert.strictEqual(toRoman(3999), 'MMMCMXCIX'));
t('toRoman(0) RangeError', () => throwsType(() => toRoman(0), RangeError));
t('toRoman(4000) RangeError', () => throwsType(() => toRoman(4000), RangeError));
t('toRoman(1.5) TypeError', () => throwsType(() => toRoman(1.5), TypeError));
t('fromRoman(XLII)', () => assert.strictEqual(fromRoman('XLII'), 42));
t('fromRoman(MMXXIV)', () => assert.strictEqual(fromRoman('MMXXIV'), 2024));
t('fromRoman(IIII) SyntaxError', () => throwsType(() => fromRoman('IIII'), SyntaxError));
t('fromRoman("") TypeError', () => throwsType(() => fromRoman(''), TypeError));
t('fromRoman(IC) SyntaxError', () => throwsType(() => fromRoman('IC'), SyntaxError));`)),
  },
  {
    id: 'code-intervals', skill: 'code', title: 'Implement interval merging from a spec', mode: 'write', quick: false,
    files: { 'SPEC.md': INTERVALS_SPEC, 'intervals.js': "module.exports = { mergeIntervals() { throw new Error('not implemented'); } };\n" },
    prompt: 'Implement intervals.js exactly as described in SPEC.md, including every edge case.',
    reference: { 'intervals.js': INTERVALS_REF },
    score: ({ dir }) => hidden(dir, check(`
const { mergeIntervals: m } = require('./intervals');
t('empty', () => assert.deepStrictEqual(m([]), []));
t('classic', () => assert.deepStrictEqual(m([[1,3],[2,6],[8,10],[15,18]]), [[1,6],[8,10],[15,18]]));
t('touching merges', () => assert.deepStrictEqual(m([[1,4],[4,5]]), [[1,5]]));
t('unsorted', () => assert.deepStrictEqual(m([[8,10],[1,3],[2,6]]), [[1,6],[8,10]]));
t('nested', () => assert.deepStrictEqual(m([[1,10],[2,3]]), [[1,10]]));
t('single', () => assert.deepStrictEqual(m([[1,2]]), [[1,2]]));
t('no mutation + new array', () => { const i = [[5,6],[1,2],[2,3]]; const copy = JSON.stringify(i); const r = m(i); assert.strictEqual(JSON.stringify(i), copy); assert.notStrictEqual(r, i); });
t('start>end RangeError', () => throwsType(() => m([[5,1]]), RangeError));`)),
  },
  {
    id: 'bugfix-paginate', skill: 'bugfix', title: 'Fix three bugs in a pagination helper', mode: 'write', quick: true,
    files: {
      'paginate.js': PAGINATE_BUGGY,
      'paginate.test.js': "const assert = require('node:assert'); const { paginate } = require('./paginate');\nassert.deepStrictEqual(paginate([1,2,3,4,5], 1, 2).items, [1, 2]);\nconsole.log('ok');\n",
    },
    prompt: 'paginate.test.js fails. The comments in paginate.js describe the intended behaviour. Fix every bug in paginate.js (there may be more than one). Do not edit the test.',
    reference: { 'paginate.js': PAGINATE_FIXED },
    score: ({ dir }) => hidden(dir, check(`
const { paginate: p } = require('./paginate');
t('page 1', () => assert.deepStrictEqual(p([1,2,3,4,5], 1, 2).items, [1,2]));
t('page 2', () => assert.deepStrictEqual(p([1,2,3,4,5], 2, 2).items, [3,4]));
t('last partial page', () => assert.deepStrictEqual(p([1,2,3,4,5], 3, 2).items, [5]));
t('totalPages rounds up', () => assert.strictEqual(p([1,2,3,4,5], 1, 2).totalPages, 3));
t('totalPages exact', () => assert.strictEqual(p([1,2,3,4], 1, 2).totalPages, 2));
t('hasNext', () => { assert.strictEqual(p([1,2,3,4,5], 1, 2).hasNext, true); assert.strictEqual(p([1,2,3,4,5], 3, 2).hasNext, false); });
t('does not mutate or reorder', () => { const i = [3,1,2]; const r = p(i, 1, 3); assert.deepStrictEqual(i, [3,1,2]); assert.deepStrictEqual(r.items, [3,1,2]); });
t('empty', () => { const r = p([], 1, 2); assert.deepStrictEqual(r.items, []); assert.strictEqual(r.totalPages, 0); });`)),
  },
  {
    id: 'research-config', skill: 'research', title: 'Find the effective setting (docs are outdated)', mode: 'read', quick: true,
    files: CONFIG_FILES,
    prompt: 'Answer from the code, not the docs. What is the effective grace period in days when the GRACE_DAYS environment variable is NOT set, and which source file determines it? Answer in two short sentences. Do not modify any files.',
    score: async ({ answer }) => {
      const num = has(answer, /\b5\b/) ? 0.5 : 0;
      const file = has(answer, /env\.js/) ? 0.5 : 0;
      const wrongOnly = has(answer, /\b7\b/) && !has(answer, /\b5\b/);
      return { score: wrongOnly ? 0 : num + file, detail: `${num ? 'value 5 ✓' : 'value 5 ✗'}, ${file ? 'src/env.js ✓' : 'src/env.js ✗'}${wrongOnly ? ' (fell for the outdated 7)' : ''}` };
    },
  },
  {
    id: 'research-callchain', skill: 'research', title: 'Trace a call path across files', mode: 'read', quick: false,
    files: CHAIN_FILES,
    prompt: 'Trace the call path from the POST /signup route handler down to sendEmail. List the functions in call order, one per line, from the route handler to sendEmail. Only include functions that are really on that path. Do not modify any files.',
    score: async ({ answer }) => {
      const names = ['handleSignup', 'createUser', 'notifyUser', 'sendEmail'];
      const present = names.filter((n) => answer.includes(n));
      // In order = the names can be found left-to-right as a subsequence. (An intro like "…down to sendEmail"
      // mentions a name early without making the listed path wrong, so first occurrences must not decide.)
      let at = 0; let ordered = true;
      for (const n of present) { const i = answer.indexOf(n, at); if (i < 0) { ordered = false; break; } at = i + n.length; }
      const base = present.length / names.length;
      return { score: ordered ? base : base * 0.8, detail: `${present.length}/${names.length} functions named${present.length > 1 ? (ordered ? ' in order' : ' but out of order') : ''}` };
    },
  },
  {
    id: 'review-bug', skill: 'review', title: 'Catch an off-by-one in a diff', mode: 'read', quick: true,
    files: { 'change.diff': REVIEW_BUG_DIFF }, prompt: REVIEW_PROMPT('change.diff'),
    score: async ({ answer }) => {
      const verdict = /^\s*REQUEST_CHANGES\b/i.test(answer) ? 0.4 : 0;
      const why = has(answer, /length\s*-\s*1|denominator|divid|off[- ]by[- ]one|n\s*-\s*1|xs\.length/i) ? 0.6 : 0;
      return { score: verdict + why, detail: `${verdict ? 'verdict ✓' : 'verdict ✗'}, ${why ? 'named the bug ✓' : 'did not name the bug ✗'}` };
    },
  },
  {
    id: 'review-clean', skill: 'review', title: 'Approve a correct change (no false alarms)', mode: 'read', quick: false,
    files: { 'change.diff': REVIEW_CLEAN_DIFF }, prompt: REVIEW_PROMPT('change.diff'),
    score: async ({ answer }) => ({ score: /^\s*APPROVE\b/i.test(answer) ? 1 : 0, detail: /^\s*APPROVE\b/i.test(answer) ? 'approved ✓' : 'rejected a correct change ✗' }),
  },
  {
    id: 'code-calc', skill: 'code', title: 'Write an expression evaluator (precedence traps)', mode: 'write', quick: false,
    files: { 'SPEC.md': CALC_SPEC, 'calc.js': "module.exports = { evaluate() { throw new Error('not implemented'); } };\n" },
    prompt: 'Implement calc.js exactly as described in SPEC.md. Pay close attention to precedence and associativity, and to every error case.',
    reference: { 'calc.js': CALC_REF },
    score: ({ dir }) => hidden(dir, check(`
const { evaluate: e } = require('./calc');
t('1+2*3', () => assert.strictEqual(e('1+2*3'), 7));
t('(1+2)*3', () => assert.strictEqual(e('(1+2)*3'), 9));
t('2^3^2 right assoc', () => assert.strictEqual(e('2^3^2'), 512));
t('-2^2 = -4', () => assert.strictEqual(e('-2^2'), -4));
t('(-2)^2 = 4', () => assert.strictEqual(e('(-2)^2'), 4));
t('10/4', () => assert.strictEqual(e('10/4'), 2.5));
t('2*-3', () => assert.strictEqual(e('2*-3'), -6));
t('--3', () => assert.strictEqual(e('--3'), 3));
t('2^-1', () => assert.strictEqual(e('2^-1'), 0.5));
t('spaces', () => assert.strictEqual(e('  1 +  1 '), 2));
t('decimals', () => assert.strictEqual(e('1.5*2'), 3));
t('3-2-1 left assoc', () => assert.strictEqual(e('3-2-1'), 0));
t('8/4/2 left assoc', () => assert.strictEqual(e('8/4/2'), 1));
t('1/0 RangeError', () => throwsType(() => e('1/0'), RangeError));
t('(1+2 SyntaxError', () => throwsType(() => e('(1+2'), SyntaxError));
t('1+ SyntaxError', () => throwsType(() => e('1+'), SyntaxError));
t('empty SyntaxError', () => throwsType(() => e(''), SyntaxError));
t('"2 3" SyntaxError', () => throwsType(() => e('2 3'), SyntaxError));
t('1+a SyntaxError', () => throwsType(() => e('1+a'), SyntaxError));`)),
  },
  {
    id: 'bugfix-dates', skill: 'bugfix', title: 'Fix date maths bugs (leap years, month clamping, DST)', mode: 'write', quick: false,
    files: {
      'dates.js': DATES_BUGGY,
      'dates.test.js': "const assert = require('node:assert'); const { isLeapYear } = require('./dates');\nassert.strictEqual(isLeapYear(1900), false);\nconsole.log('ok');\n",
    },
    prompt: 'dates.test.js fails. The comments at the top of dates.js are the specification. Fix every bug in dates.js (there are several, in different functions). Do not edit the test.',
    reference: { 'dates.js': DATES_FIXED },
    score: ({ dir }) => hidden(dir, check(`
const { isLeapYear: L, addMonths: A, daysBetween: D } = require('./dates');
const iso = (d) => d.toISOString();
t('1900 not leap', () => assert.strictEqual(L(1900), false));
t('2000 leap', () => assert.strictEqual(L(2000), true));
t('2024 leap / 2023 not', () => { assert.strictEqual(L(2024), true); assert.strictEqual(L(2023), false); });
t('Jan 31 + 1 (leap) -> Feb 29', () => assert.strictEqual(iso(A(new Date('2024-01-31T10:00:00Z'), 1)), '2024-02-29T10:00:00.000Z'));
t('Jan 31 + 1 -> Feb 28', () => assert.strictEqual(iso(A(new Date('2023-01-31T10:00:00Z'), 1)), '2023-02-28T10:00:00.000Z'));
t('Mar 31 - 1 -> Feb 29', () => assert.strictEqual(iso(A(new Date('2024-03-31T00:00:00Z'), -1)), '2024-02-29T00:00:00.000Z'));
t('Nov 15 + 3 crosses year', () => assert.strictEqual(iso(A(new Date('2024-11-15T00:00:00Z'), 3)), '2025-02-15T00:00:00.000Z'));
t('addMonths does not mutate', () => { const d = new Date('2024-01-31T00:00:00Z'); const before = d.getTime(); A(d, 1); assert.strictEqual(d.getTime(), before); });
t('daysBetween ignores time of day', () => assert.strictEqual(D(new Date('2024-01-01T23:00:00Z'), new Date('2024-01-02T01:00:00Z')), 1));
t('daysBetween negative', () => assert.strictEqual(D(new Date('2024-01-05T00:00:00Z'), new Date('2024-01-02T12:00:00Z')), -3));
t('daysBetween across a leap day', () => assert.strictEqual(D(new Date('2024-02-28T00:00:00Z'), new Date('2024-03-01T00:00:00Z')), 2));`)),
  },
  {
    id: 'research-retry', skill: 'research', title: 'Compute a real value through a config override chain', mode: 'read', quick: false,
    files: RETRY_FILES,
    prompt: 'Answer from the code, not the docs. When NODE_ENV is "production", how many milliseconds is the delay for the 5th retry (attempt index 4, zero-based)? Show the arithmetic briefly and state the final number. Do not modify any files.',
    score: async ({ answer }) => {
      if (has(answer, /\b3000\b|\b3,000\b/)) return { score: 1, detail: 'final value 3000 ✓ (capped)' };
      if (has(answer, /\b3200\b|\b3,200\b/)) return { score: 0.3, detail: 'computed 3200 but missed the 3000 cap' };
      return { score: 0, detail: has(answer, /\b5000\b|\b16200\b/) ? 'used the non-production config' : 'wrong value' };
    },
  },
  {
    id: 'review-subtle', skill: 'review', title: 'Catch a subtle sort bug that the tests miss', mode: 'read', quick: false,
    files: { 'change.diff': REVIEW_SUBTLE_DIFF }, prompt: REVIEW_PROMPT('change.diff'),
    score: async ({ answer }) => {
      const verdict = /^\s*REQUEST_CHANGES\b/i.test(answer) ? 0.3 : 0;
      const sort = has(answer, /comparator|lexicograph|alphabetic|string (sort|compar)|numeric(ally)? sort|\ba\s*-\s*b\b|default sort/i) ? 0.5 : 0;
      const mutate = has(answer, /mutat|in[- ]place|modifies? (the )?(input|original|array)|side effect/i) ? 0.2 : 0;
      return { score: verdict + sort + mutate, detail: `${verdict ? 'verdict ✓' : 'verdict ✗'}, ${sort ? 'sort bug ✓' : 'sort bug ✗'}, ${mutate ? 'mutation ✓' : 'mutation ✗'}` };
    },
  },
];

export const benchmarksFor = (mode: 'quick' | 'full'): BenchTask[] => BENCHMARKS.filter((b) => mode === 'full' || b.quick);

/**
 * Score an attempt, normalised against the untouched starter so accidental passes don't count:
 * normalised = (raw - starter) / (1 - starter). Read-only tasks have no starter (baseline 0).
 */
export async function scoreNormalized(task: BenchTask, dir: string, answer: string, pristineDir?: string): Promise<{ score: number; raw: number; baseline: number; detail: string }> {
  const r = await task.score({ dir, answer });
  let baseline = 0;
  if (task.mode === 'write' && pristineDir) baseline = (await task.score({ dir: pristineDir, answer: '' })).score;
  const score = baseline >= 1 ? r.score : Math.max(0, (r.score - baseline) / (1 - baseline));
  return { score, raw: r.score, baseline, detail: baseline > 0 ? `${r.detail} (starter already passed ${Math.round(baseline * 100)}%)` : r.detail };
}
