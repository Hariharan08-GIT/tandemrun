# Foundry

**One prompt. A team of coding agents.** Foundry coordinates the coding agents you already have (Claude Code, Codex, AGY, or any command-line agent you describe) on a single task: a *head* agent plans the work, the others research, build and review, Foundry runs your tests, and you get a finished git branch to review and merge. Your files change only when you press **Merge**.

```bash
npm install && npm link          # Node 24+, git, and at least one signed-in agent CLI
foundry doctor                   # checks your setup and tells you how to fix anything
cd ~/my-project && foundry web   # opens http://localhost:4318 : type what you want built
```

## Why

- **Different agents are good at different things**, and you can measure it: `foundry calibrate` tests each of your agents on small coding, bug-fixing, research and review tasks (hidden tests, no AI judge) and the planner uses the results.
- **One agent, many accounts.** Several logins of the same agent (separate quotas) are treated as one agent with several *slots*: work is spread across them and fails over when one runs out.
- **Safe by construction.** Each run is a separate git worktree and branch; agents run in their own sandboxes and Foundry never turns those off; timeouts, stall detection and the final verdict are plain code, not AI judgement. See the [security model](docs/security.md), including what it does *not* protect.
- **Simple by default, customisable underneath.** One prompt box in the browser (or one command in the terminal); everything else is optional.

## What you get

| | |
|---|---|
| **Browser or terminal** | One engine, two interfaces, switch any time. Live run view with a lane per agent, plan approval, Stop, diff viewer, one-click merge/discard. |
| **Head-supervised runs** | Plan → parallel research → one-at-a-time edits (a commit per step) → your tests → review → fix rounds if needed. |
| **Custom agents** | Add any CLI agent with a small [JSON file](docs/agents.md) (no code), including multi-account setups. |
| **Per-project settings** | A committed [`.foundry.json`](docs/configuration.md#per-project-settings-foundryjson) shares test command, setup and house rules with your team. |
| **Presets and house rules** | Fast & light / Balanced / Thorough; your conventions added to every agent's instructions. |
| **First-run help** | `foundry doctor`, an onboarding card with a live "test my agents" button, concrete fixes for every problem. |
| **Background service** | `foundry service install` (systemd user unit on Linux, launchd agent on macOS). |

## Documentation

- [Getting started](docs/getting-started.md)
- [How it works](docs/concepts.md)
- [Configuration](docs/configuration.md): settings, presets, `.foundry.json`, calibration, background service
- [Custom agents](docs/agents.md)
- [Security model](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)

## Commands

```
foundry                         start in your chosen interface (foundry ui cli|web)
foundry web                     browser interface
foundry run "<task>"            one run in the terminal
foundry doctor | ping           check setup / test each agent
foundry agents | agent …        list agents / manage custom agents
foundry calibrate [--full]      measure your agents; `foundry scores` shows the table
foundry preset|presets|config   customise
foundry runs | show <id>        history and a run's timeline
foundry init                    create a .foundry.json for this project
foundry service …               run in the background
```

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Adapters, worktrees, scripted pipeline, CLI | done |
| 1 | Head agent loop, quota pool, SQLite state | done |
| 2 | Browser UI (Next.js) | done |
| 3 | Per-agent model/effort, house rules, presets, calibration | done |
| 4 | Custom agents, per-project config, onboarding/doctor, background service, docs | **done** |

Linux is where it is built and tested. **macOS is untested** (no Linux-only calls are used; the launchd service file is written to spec). Windows: use WSL2.

## Known limits

- A slot runs one job at a time, so two parallel steps for the same single-account agent queue.
- Runs are not resumable: an interrupted run keeps its branch and commits but is not continued.
- Settings are per machine (plus `.foundry.json` per project), not per user account.
- Calibration is a sample, not a verdict; the quick set is a sanity check. UI-design quality is not scored.
- The local interface has no login by design: it only listens on `127.0.0.1`. Don't expose it.

## Development

```bash
npm install
npm test            # ~125 tests; no real agents needed (fake agents + real subprocesses)
npm run typecheck   # engine, daemon, CLI and the Next.js app
npm run foundry -- <command>
```

Layout: `packages/core` (engine, adapters, pool, store, plan validation, calibration, doctor, project config), `packages/daemon` (dependency-free local HTTP API + event stream), `packages/cli`, `packages/web` (Next.js). The engine is TypeScript run directly by Node (type stripping); `node:sqlite` is used, so there are no native dependencies.

License: MIT.
