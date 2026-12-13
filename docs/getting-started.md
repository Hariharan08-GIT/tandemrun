# Getting started

Foundry runs a team of coding agents (Claude Code, Codex, AGY, or your own) on a task you describe in plain words. A *head* agent plans the work, the others do their parts in a separate git branch, Foundry runs your tests, and you get a finished branch to review and merge. Nothing touches your files until you press **Merge**.

## What you need

- **Node.js 24 or newer** (Foundry runs TypeScript directly, no build step for the engine).
- **git 2.17+**.
- **At least one coding agent CLI that is already signed in**: [Claude Code](https://claude.com/claude-code), Codex, AGY — or any command-line agent you describe in a JSON file ([custom agents](agents.md)).
- Linux (developed and tested here). macOS should work — nothing Linux-specific is used — but has **not been tested on a Mac**. Windows: use WSL2.

## Install

```bash
git clone https://github.com/radheshpai87/foundry-agents.git && cd foundry-agents
npm install
npm link            # optional: puts the `foundry` command on your PATH
```

Without `npm link`, use `npm run foundry -- <command>` in the repository, or `./packages/cli/src/index.ts <command>`.

## 1. Check your setup

```bash
foundry doctor
```

It checks Node, git, which agents it can find (and how many accounts), storage, and the browser ports, and prints a concrete fix for anything wrong. Then:

```bash
foundry ping          # sends one tiny message to each agent: proves it is signed in and answering
```

If an agent fails here it almost always needs you to sign in once (run it by hand in a terminal), or it is out of quota.

## 2. Run something

**In the browser** (the easy way):

```bash
cd ~/my-project          # any git repository with at least one commit
foundry web              # first run builds the interface (about 30 s), then opens http://localhost:4318
```

Type what you want, press **Build it**, watch the team work, then review the diff and press **Merge changes** (or **Discard**). A folder that is not yet a git project gets a "Set it up for me" button.

**In the terminal:**

```bash
foundry run "Add a search box to the header that filters the product list"
```

Choose which one plain `foundry` starts with `foundry ui web` or `foundry ui cli` (you can switch any time; type `:web` at the terminal prompt to jump to the browser).

## 3. Make it yours (all optional)

| I want to… | Do this |
|---|---|
| Stop typing a test command | Nothing: `npm test`, `pytest`, `go test`, `cargo test` and `make test` are detected. Or put it in the project's [`.foundry.json`](configuration.md#per-project-settings-foundryjson) (`foundry init` creates one). |
| Tell every agent my conventions | Advanced → *House rules* (or `foundry config rules.global "…"`), or `rules` in `.foundry.json` to share with your team. |
| Be asked before a plan runs | Advanced → *Ask me first* (`foundry config autonomy approve`). |
| Spend less quota / think harder | Presets: Fast & light, Balanced, Thorough (`foundry preset fast`). |
| Know what my agents are actually good at | `foundry calibrate` (Advanced → Calibration). |
| Add another agent | [Custom agents](agents.md). |
| Keep running after I close the terminal | `foundry service install` ([how](configuration.md#running-in-the-background)). |

## Next

- [How it works](concepts.md)
- [Configuration reference](configuration.md)
- [Custom agents](agents.md)
- [Security model](security.md)
- [Troubleshooting](troubleshooting.md)
