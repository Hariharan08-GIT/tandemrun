# Getting started

Tandemrun runs a team of coding agents (Claude Code, Codex, AGY, or your own) on a task you describe in plain words. A *head* agent plans the work, the others do their parts in a separate git branch, Tandemrun runs your tests, and you get a finished branch to review and merge. Nothing touches your files until you press **Merge** (in a brand-new, empty project the finished files are merged for you, so they just appear in your folder).

## What you need

- **Node.js 24 or newer** (Tandemrun runs TypeScript directly, no build step for the engine).
- **git 2.17+**.
- **At least one coding agent CLI that is already signed in**: [Claude Code](https://claude.com/claude-code), Codex, AGY — or any command-line agent you describe in a JSON file ([custom agents](agents.md)).
- Linux (developed and tested here). macOS should work — nothing Linux-specific is used — but has **not been tested on a Mac**. Windows: use WSL2.

## Install

```bash
npm install -g tandemrun
```

That installs the `tandemrun` command. To run from source instead (for contributing): `git clone https://github.com/radheshpai87/tandemrun.git`, then `npm install && npm link` inside it. `npm run tandemrun -- <command>` also works without linking.

## 1. Check your setup

```bash
tandemrun doctor
```

It checks Node, git, which agents it can find (and how many accounts), storage, and the browser ports, and prints a concrete fix for anything wrong. Then:

```bash
tandemrun ping          # sends one tiny message to each agent: proves it is signed in and answering
```

If an agent fails here it almost always needs you to sign in once (run it by hand in a terminal), or it is out of quota.

## 2. Run something

**In the browser** (the easy way):

```bash
cd ~/my-project          # any git repository with at least one commit
tandemrun web              # opens http://localhost:4318
```

Type what you want, press **Build it**, watch the team work, then review the diff and press **Merge changes** (or **Discard**). A folder that is not yet a git project gets a "Set it up for me" button.

**In the terminal:**

```bash
tandemrun shell
```

This opens an interactive session in your project folder. Type what you want and watch every agent's steps live. Afterwards, just keep typing: the next message continues the same work. Useful commands inside it: `/diff` (see the changes), `/merge` (keep them), `/new` (start fresh), `/settings` and `/preset` (menus), `/runs`, `/agents`, `/doctor`, `/test <command>`, `/web` (jump to the browser) and `/help` for the full list. Change project with `cd <folder>` (or `/projects`, then `/cd 3`). Commands like `git status`, `npm test` or `ls` run as typed; start a line with `!` to force a shell command. Ctrl-C stops a running run and keeps you in the session; press it twice at the prompt (or type `/exit`) to leave.

For a single one-off run without a session: `tandemrun run "Add a search box to the header"`.

Choose which one plain `tandemrun` starts with `tandemrun ui web` or `tandemrun ui cli` (you can switch any time).

## First launch

The first time you open Tandemrun (terminal or browser) it looks at your computer, shows which coding agents it found and how many accounts each has, and asks a few quick things: a **colour theme**, which **interface** you want by default, which agent should **plan** the work, whether it should run **on its own** or ask first, and **how much you want to see** while agents work (quiet, normal, detailed or everything). It also asks whether you **trust the folder** you are in. Everything can be changed later (`/settings` in the terminal, the Theme menu and Advanced page in the browser, or `tandemrun theme <name>`). Themes: `tandem`, `ember`, `ocean`, `violet`, `forest`, `mono`, `terminal` (your terminal's own colours), `system` (your computer's light or dark setting in the browser), `omarchy` (matches your Omarchy theme), or any `#rrggbb`.

## 3. Make it yours (all optional)

| I want to… | Do this |
|---|---|
| Stop typing a test command | Nothing: `npm test`, `pytest`, `go test`, `cargo test` and `make test` are detected. Or put it in the project's [`.tandemrun.json`](configuration.md#per-project-settings-tandemrunjson) (`tandemrun init` creates one). |
| Tell every agent my conventions | Advanced → *House rules* (or `tandemrun config rules.global "…"`), or `rules` in `.tandemrun.json` to share with your team. |
| Be asked before a plan runs | Advanced → *Ask me first* (`tandemrun config autonomy approve`). |
| Spend less quota / think harder | Presets: Fast & light, Balanced, Thorough (`tandemrun preset fast`). |
| Know what my agents are actually good at | `tandemrun calibrate` (Advanced → Calibration). |
| Add another agent | [Custom agents](agents.md). |
| Keep running after I close the terminal | `tandemrun service install` ([how](configuration.md#running-in-the-background)). |

## Next

- [How it works](concepts.md)
- [Configuration reference](configuration.md)
- [Custom agents](agents.md)
- [Security model](security.md)
- [Troubleshooting](troubleshooting.md)


## How much you see while agents work

Tandemrun can show as little or as much of the agents' work as you like. Four levels:

| Level | You see |
| --- | --- |
| **Quiet** | The plan, who is working on what, and the result. |
| **Normal** | Plus every action an agent takes: reading a file, editing, running a command. |
| **Detailed** (default) | Plus everything each agent says, the head's reasoning, and the full answer of every step. |
| **Everything** | Plus what commands printed, the lines each edit added and removed, and the agents' thoughts. |

Change it with `/verbosity` in the terminal, `tandemrun verbosity <level>`, or the switch above the plan on a run page. Runs are stored at full detail, so you can open an old run in the browser and read it at any level.
