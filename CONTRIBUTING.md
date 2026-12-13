# Contributing

Thanks for helping! Foundry is small enough to read in an afternoon, and contributions of every size are welcome: bug reports, docs, tests, new custom-agent recipes, and code.

## Setup

```bash
git clone https://github.com/radheshpai87/foundry-agents.git
cd foundry-agents
npm install
npm test             # no real agents or accounts needed
npm run typecheck    # engine, daemon, CLI and the Next.js app
```

You need Node 24+ and git. Real agents are only needed to try things end to end; the test-suite uses scripted fake agents and real subprocesses.

## Layout

| Path | What |
|---|---|
| `packages/core` | Engine: adapters, quota pool, planning/validation, calibration, doctor, project config, SQLite store |
| `packages/daemon` | Dependency-free local HTTP API and event stream |
| `packages/cli` | The `foundry` command |
| `packages/web` | Next.js interface |
| `docs/` | User documentation |
| `examples/` | Example agent definitions and project config |

The engine is TypeScript run directly by Node (type stripping), so only *erasable* syntax is allowed: no `enum`, no constructor parameter properties, no `namespace`. `npm run typecheck` enforces this.

## Guidelines

- **Tests.** New behaviour needs a test. Prefer testing real behaviour (a real subprocess, a real git repository) over mocks; the fake agents in `packages/core/test/helpers.ts` make that cheap.
- **Safety first.** Foundry must never pass an agent a flag that disables its permission checks, and values that reach a command line must be validated. Changes touching adapters, config validation or the daemon's request checks should say how they preserve this.
- **Honest docs.** If you add a feature, document what it does *not* do. If something is untested on a platform, say so.
- **Small pull requests** with a clear description are easiest to review. Match the existing style; there is no formatter to run.

## Adding an agent recipe

Working definitions for specific CLIs are very welcome in `examples/agents/`. Please only submit one you have actually run (`foundry agent check <id>` should pass), and note the CLI version you used.

## Reporting bugs

Open an issue with the output of `foundry doctor` (remove anything private). For security problems see [SECURITY.md](SECURITY.md).
