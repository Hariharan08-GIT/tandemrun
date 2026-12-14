// Packs build/package, installs the tarball into an empty directory (exactly what
// `npm install -g tandemrun` does) and checks that the installed command works.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'tandemrun-smoke-'));
const sh = (cmd, args, cwd, env = {}) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const fail = (msg, r) => { console.error(`FAIL: ${msg}`); if (r) console.error(r.stdout, r.stderr); rmSync(tmp, { recursive: true, force: true }); process.exit(1); };

const pack = sh('npm', ['pack', join(root, 'build', 'package'), '--pack-destination', tmp, '--silent'], root);
if (pack.status !== 0) fail('npm pack', pack);
const tgz = readdirSync(tmp).find((f) => f.endsWith('.tgz'));
const prefix = join(tmp, 'prefix'); mkdirSync(prefix);
const inst = sh('npm', ['install', '-g', '--prefix', prefix, join(tmp, tgz)], tmp);
if (inst.status !== 0) fail('npm install -g', inst);

const bin = join(prefix, 'bin', 'tandemrun');
if (!existsSync(bin)) fail('the tandemrun command was not installed');
const home = join(tmp, 'home'); mkdirSync(home);
const env = { HOME: home, XDG_CONFIG_HOME: join(home, 'c'), XDG_DATA_HOME: join(home, 'd') };
const v = sh(bin, ['--version'], tmp, env);
if (v.status !== 0 || !/^\d+\.\d+\.\d+/.test(v.stdout.trim())) fail('tandemrun --version', v);
const d = sh(bin, ['doctor'], tmp, env);
if (!/Tandemrun|ready|agent/i.test(d.stdout + d.stderr)) fail('tandemrun doctor printed nothing useful', d);
const a = sh(bin, ['agents'], tmp, env);
if (a.status !== 0) fail('tandemrun agents', a);

// The web interface must start from the installed copy. Skipped (loudly) when something already
// listens on its ports, e.g. a developer's own running instance: we would be testing that instead.
const busy = async (port) => { try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; } };
let webChecked = false;
if (await busy(4317) || await busy(4318)) {
  console.log('NOTE: ports 4317/4318 are in use, so the packaged web interface was NOT started in this run.');
} else {
const repo = join(tmp, 'proj'); mkdirSync(repo);
for (const args of [['init'], ['config', 'user.email', 's@example.invalid'], ['config', 'user.name', 'smoke']]) sh('git', args, repo);
sh('git', ['commit', '--allow-empty', '-m', 'init'], repo);
const web = spawn(bin, ['web', '--no-open'], { cwd: repo, env: { ...process.env, ...env }, stdio: 'ignore' });
let page = '';
for (let i = 0; i < 60 && !page; i++) {
  await new Promise((r) => setTimeout(r, 500));
  try { const r = await fetch('http://127.0.0.1:4318/', { signal: AbortSignal.timeout(1500) }); if (r.ok) page = await r.text(); } catch { /* not up yet */ }
}
web.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 1500));
if (!/Tandemrun/.test(page)) fail('the installed web interface did not serve the Tandemrun page');
  webChecked = true;
}
console.log(`ok: installed ${tgz}, version ${v.stdout.trim()}${webChecked ? ', web interface served' : ', web check skipped'}`);
rmSync(tmp, { recursive: true, force: true });
