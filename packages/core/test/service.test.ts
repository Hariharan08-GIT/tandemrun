import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderLaunchdPlist, renderSystemdUnit, serviceCommands, serviceFile } from '../src/index.ts';

const o = { node: '/opt/node 24/bin/node', cli: '/home/u/tandemrun/packages/cli/src/index.ts', dir: '/home/u/my projects', path: '/home/u/.local/bin:/usr/bin', logDir: '/home/u/.local/share/tandemrun' };

test('systemd unit: quotes paths with spaces, carries PATH for the agent CLIs, restarts on failure', () => {
  const u = renderSystemdUnit(o);
  assert.match(u, /ExecStart="\/opt\/node 24\/bin\/node" "\/home\/u\/tandemrun\/packages\/cli\/src\/index.ts" web --no-open/);
  assert.match(u, /Environment="PATH=\/home\/u\/\.local\/bin:\/usr\/bin"/);
  assert.match(u, /WorkingDirectory=\/home\/u\/my\\x20projects/);
  assert.match(u, /Restart=on-failure/); assert.match(u, /WantedBy=default.target/);
  assert.match(renderSystemdUnit({ ...o, path: '/a%b' }), /PATH=\/a%%b/, 'a % in PATH must be escaped for systemd');
});

test('systemd unit passes systemd-analyze verify when available', (t) => {
  try { execFileSync('systemd-analyze', ['--version'], { stdio: 'ignore' }); } catch { return t.skip('systemd-analyze not installed'); }
  const d = mkdtempSync(join(tmpdir(), 'unit-')); const f = join(d, 'tandemrun.service');
  writeFileSync(f, renderSystemdUnit({ ...o, node: process.execPath, cli: process.argv[1]!, dir: d }));
  try { execFileSync('systemd-analyze', ['verify', '--user', f], { stdio: 'pipe' }); }
  catch (e: any) { const msg = String(e.stderr ?? e.message); assert.ok(!/Unknown key|Invalid|bad setting|Failed to parse/i.test(msg), msg); }
});

test('launchd plist: valid XML, escapes special characters, KeepAlive only on failure', () => {
  const p = renderLaunchdPlist({ ...o, dir: '/Users/me/A&B <proj>' });
  assert.match(p, /<string>\/Users\/me\/A&amp;B &lt;proj&gt;<\/string>/);
  assert.match(p, /<key>Label<\/key><string>dev\.tandemrun<\/string>/);
  assert.match(p, /<string>web<\/string>\s*<string>--no-open<\/string>/);
  assert.match(p, /<key>SuccessfulExit<\/key><false\/>/);
  assert.ok(p.startsWith('<?xml'));
});

test('service file locations and enable/disable commands per platform', () => {
  assert.equal(serviceFile('linux', '/home/u'), '/home/u/.config/systemd/user/tandemrun.service');
  assert.equal(serviceFile('darwin', '/Users/u'), '/Users/u/Library/LaunchAgents/dev.tandemrun.plist');
  assert.deepEqual(serviceCommands('linux', 'x').enable, [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', 'tandemrun']]);
  assert.deepEqual(serviceCommands('darwin', '/p.plist').disable, [['launchctl', 'unload', '-w', '/p.plist']]);
});
