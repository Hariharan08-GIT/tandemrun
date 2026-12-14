import { homedir } from 'node:os';
import { join } from 'node:path';

export interface ServiceOptions {
  /** Absolute path to the node binary and to the tandemrun CLI entry file. */
  node: string; cli: string;
  /** Folder new tasks default to. */
  dir: string;
  /** PATH to run with: the agent CLIs (claude, codex, agy…) must be found on it. */
  path: string;
  /** Where logs go (launchd needs explicit files; systemd uses the journal). */
  logDir: string;
}

export type ServicePlatform = 'linux' | 'darwin';
export const SERVICE_NAME = 'tandemrun';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sysdq = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;

/** systemd user unit (Linux). */
export function renderSystemdUnit(o: ServiceOptions): string {
  return `[Unit]
Description=Tandemrun: one prompt, a team of coding agents
After=network.target

[Service]
Type=simple
WorkingDirectory=${o.dir.replace(/ /g, '\\x20')}
ExecStart=${sysdq(o.node)} ${sysdq(o.cli)} web --no-open
Environment=${sysdq('PATH=' + o.path)}
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`;
}

/** launchd agent (macOS). */
export function renderLaunchdPlist(o: ServiceOptions): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.tandemrun</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(o.node)}</string>
    <string>${xml(o.cli)}</string>
    <string>web</string>
    <string>--no-open</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(o.dir)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(o.path)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${xml(join(o.logDir, 'tandemrun.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(o.logDir, 'tandemrun.err.log'))}</string>
</dict>
</plist>
`;
}

export function serviceFile(platform: ServicePlatform, home = homedir()): string {
  return platform === 'darwin' ? join(home, 'Library', 'LaunchAgents', 'dev.tandemrun.plist') : join(home, '.config', 'systemd', 'user', `${SERVICE_NAME}.service`);
}

/** The commands that turn the file on/off. Shown to the user and run by `tandemrun service install|uninstall`. */
export function serviceCommands(platform: ServicePlatform, file: string): { enable: string[][]; disable: string[][] } {
  if (platform === 'darwin') return { enable: [['launchctl', 'load', '-w', file]], disable: [['launchctl', 'unload', '-w', file]] };
  return {
    enable: [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', SERVICE_NAME]],
    disable: [['systemctl', '--user', 'disable', '--now', SERVICE_NAME]],
  };
}
