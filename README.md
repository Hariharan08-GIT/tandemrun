<p align="center">
  <img src="docs/images/logo.svg" alt="Tandemrun" width="320">
</p>

<p align="center">
  <b>One prompt. A team of coding agents.</b><br>
  Coordinate Claude Code, Codex, AGY, or any CLI agent on a single task: planned, built in parallel, tested, and handed to you as a git branch.
</p>

<p align="center">
  <a href="https://github.com/radheshpai87/tandemrun/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/radheshpai87/tandemrun/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Node 24+" src="https://img.shields.io/badge/node-%E2%89%A524-339933.svg">
  <img alt="Linux tested" src="https://img.shields.io/badge/platform-Linux%20(tested)%20%C2%B7%20macOS%20(untested)-lightgrey.svg">
  <img alt="Status: pre-1.0" src="https://img.shields.io/badge/status-pre--1.0-orange.svg">
</p>

<p align="center">
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="docs/concepts.md">How it works</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/agents.md">Custom agents</a> ·
  <a href="docs/security.md">Security</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="docs/images/run-live.png" alt="Tandemrun running a task: Codex and Claude work in parallel while a custom agent waits to build" width="900">
</p>
<p align="center"><sub>Screenshots use a demo project with scripted stand-in agents.</sub></p>

## What is Tandemrun?

You describe what you want in plain words. A **head agent** plans the work and hands steps to a **team**: read-only research and review run in parallel, steps that change files run one at a time on a separate git branch (one commit per step). Tandemrun runs your tests itself, lets the head add fix rounds if something fails, and gives you a finished branch with a diff to **merge or discard**. Nothing touches your files until you press Merge.

It does not replace your agents. It coordinates the ones you already use, and measures what each is actually good at.

> **Why “Tandemrun”?** A tandem is a bicycle built for several riders pedalling together; a run is one job, start to finish. Your agents ride the same run, with one of them steering.

## Quick start

You need **Node 24+**, **git**, and at least one coding-agent CLI that is already signed in ([Claude Code](https://claude.com/claude-code), Codex, AGY, or [your own](docs/agents.md)).

```bash
npm install -g tandemrun     # installs the `tandemrun` command

tandemrun doctor            # checks your setup and tells you exactly how to fix anything
tandemrun ping              # one tiny message to each agent: proves it is signed in and answering

cd ~/my-project           # any git repository with at least one commit
tandemrun web               # opens http://localhost:4318
```

Prefer the terminal? Start an interactive session, like a chat with your team:

```bash
tandemrun shell
```

Type what you want built and watch each agent work, live. When it finishes, keep typing to change or extend it: the next message builds on the last. Real commands such as `git status` or `npm test` run as typed, `cd` changes project, and slash commands cover the rest (`/diff`, `/merge`, `/runs`, `/agents`, `/doctor`, `/settings`, `/preset`, `/projects`, `/test`, `/new`, `/exit`, `/help`). Tab completes, and Ctrl-C stops a run without leaving. For a single one-off run: `tandemrun run "<task>"`.

Want to hack on Tandemrun itself? Run it from source: see [CONTRIBUTING](CONTRIBUTING.md).

## How a run works

<p align="center">
  <img src="docs/images/how-a-run-works.png" alt="Flowchart: you describe a task; the head agent plans; read-only steps run in parallel; editing steps run one at a time with a commit each; Tandemrun runs your tests; if all is good you review the diff and merge, otherwise the head adds fix steps and the loop runs again" width="900">
</p>

Every run lives in its own **git worktree**. Timeouts, stuck-agent detection, the sandbox settings, the test run and the final verdict are enforced by plain code, not by an AI: the head can plan, but it cannot declare success over failing tests. Details in [How it works](docs/concepts.md).

<p align="center">
  <img src="docs/images/run-result.png" alt="A finished run: verdict, per-agent steps, and a diff with Merge and Discard buttons" width="900">
</p>

## Features

| | |
|---|---|
| **Good-looking interfaces** | Interface work goes to the agent best at design and is held to a design brief (typography, colour tokens, spacing, real copy, states, accessibility); the review checks the look, not only the code. |
| **See what agents do** | Choose how much you see: Quiet, Normal, Detailed (default: every message the agents write) or Everything (command output, file edits, thoughts). `/verbosity` in the terminal, a switch on every run page. |
| **Your colours** | Pick a theme at first launch (and change it any time): Tandem teal, Ember, Ocean, Violet, Forest, Mono, a custom colour, the terminal's own colours, your system's light/dark setting, or your Omarchy theme. The terminal and the browser share the choice. |
| **Asks before touching a folder** | "Do you trust this folder?" the first time agents work somewhere (`tandemrun trust`). |
| **Browser or terminal** | One engine, two interfaces, switch any time. Live lanes per agent that show what each one is doing right now (files it reads, commands it runs, what it edits), plan approval, Stop, diff viewer, one-click merge/discard. |
| **Measured, not assumed** | `tandemrun calibrate` gives each agent small coding, bug-fixing, research and review tasks scored by **hidden tests and known answers, never an AI judge**. The planner uses the results. |
| **One agent, many accounts** | Several logins of the same agent are *slots* of one agent: work is spread across them, backed off on quota errors, failed over automatically. |
| **Custom agents, no code** | Add any CLI agent with a small [JSON file](docs/agents.md): text or streaming-JSON output, per-mode flags, model/effort templates, multi-account slots. |
| **Per-project settings** | A committed [`.tandemrun.json`](docs/configuration.md#per-project-settings-tandemrunjson) shares test command, setup and house rules with your team. |
| **Your rules, your pace** | House rules for every agent, per-agent model and effort, presets (Fast & light / Balanced / Thorough), "ask me first" mode. |
| **Safe by construction** | Isolated worktrees, agents keep their own sandboxes (Tandemrun never passes a permission-bypass flag), localhost-only interface. Honest limits in the [security model](docs/security.md). |
| **First-run help** | `tandemrun doctor`, an onboarding checklist with a live "test my agents" button, a concrete fix for every problem. |
| **Runs in the background** | `tandemrun service install` (systemd user unit on Linux, launchd agent on macOS). |

<p align="center">
  <img src="docs/images/home.png" alt="The home screen: one prompt box, your team, recent runs" width="900">
</p>

## Measure your agents

```text
$ tandemrun calibrate --full
✔ claude  code-calc           100%  19s  19/19 hidden checks passed
✔ codex   bugfix-paginate     100%  32s  8/8 hidden checks passed (starter already passed 38%)
◐ codex   review-bug           60%  14s  verdict ✗, named the bug ✓
✘ codex   review-clean          0%  13s  rejected a correct change ✗
◐ codex   review-subtle        70%  17s  verdict ✗, sort bug ✓, mutation ✓
!  claude  review-subtle       err   0s  every claude slot is cooling down (back in 300s)
…
agent     code     bugfix   research review   avg time
claude    100%     100%     100%     100%     11s     (1 task errored: usage limit, not scored)
codex     100%     100%     100%     43%      26s
agy       100%     100%     100%     100%     33s
```

*Excerpt of a real run on the author's machine (lines trimmed). Note the errored task: a quota or login problem is recorded as an error, never as a 0% score. Results vary by agent version, model and day, so Tandemrun averages the three most recent results per task and flags scores as out of date when you change a model.* The planner is told "measured here: …" for each agent and prefers the higher scorer; the fallback plan picks the best-measured agent per role.

## Add your own agent

```json
{
  "id": "mycoder",
  "label": "MyCoder",
  "detect": "mycoder",
  "command": ["mycoder", "--yes", "--message", "{prompt}"],
  "read":  ["--read-only"],
  "write": ["--allow-edits"],
  "output": { "format": "text" }
}
```

Save it in `~/.config/tandemrun/agents/`, run `tandemrun agent check mycoder`, and it joins the team. Commands may not start with a shell, and an agent with no safe read-only mode (`"read": null`) only receives editing steps. Full reference and templates: [Custom agents](docs/agents.md).

## Commands

```text
tandemrun web                     browser interface          tandemrun doctor | ping     check setup / test each agent
tandemrun shell                   interactive terminal session   tandemrun agents | agent …  list agents / manage custom ones
tandemrun calibrate [--full]      measure your agents        tandemrun preset|config     customise
tandemrun runs | show <id>        history and timelines      tandemrun init              create a .tandemrun.json
tandemrun service install         keep running in background tandemrun ui web|cli        choose the default interface
```

## Requirements and platform support

| | |
|---|---|
| Node.js | 24 or newer |
| git | 2.17 or newer |
| Agents | at least one signed-in CLI: Claude Code, Codex, AGY, or a [custom agent](docs/agents.md) |
| Linux | developed and tested |
| macOS | should work (no Linux-specific calls; launchd service file) but **untested** |
| Windows | use WSL2 |

## Security in one paragraph

Agents never edit your checkout: they work in a separate branch. They keep their own sandboxes, and Tandemrun never turns permission checks off. But Tandemrun is **not** a sandbox for your machine: agents can read what your user can read, your test and setup commands run with your permissions, and custom agents are fully trusted. Only run it on repositories whose tests you would run yourself. Read [the full model](docs/security.md) before using unattended mode on anything important.

## Known limits

- Runs are not resumable after Tandemrun exits (the branch and commits are kept).
- A slot runs one job at a time, so parallel steps for one single-account agent queue.
- Calibration is a small sample, not a verdict; UI-design quality is not scored.
- The local interface has no login by design: it listens on `127.0.0.1` only. Don't expose it.

## Contributing

Bug reports, docs, tests, agent recipes and code are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md); for vulnerabilities see [SECURITY.md](SECURITY.md).

```bash
npm install && npm test && npm run typecheck
```

## License

[MIT](LICENSE) © Radhesh Pai
