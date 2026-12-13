# Foundry

One head agent coordinating many coding agents (Claude Code, AGY, Codex) from a single prompt.
Interface is your choice and switchable any time: **terminal or browser** (`foundry ui cli|web`).

## Status: Phase 1 complete (head agent engine, terminal only)

| Phase | Scope | State |
|---|---|---|
| 0 | Adapters, normalized events, worktrees, scripted pipeline, CLI | done |
| 1 | Head agent loop, watcher, quota pool + cooldowns, SQLite state | **done** |
| 2 | Browser UI (Next.js): Home / Run / Result | next |
| 3 | Advanced settings, calibration/benchmarks | planned |
| 4 | Polish for other users: auto-detect, docs, macOS, plugin format | planned |

## Try it

```bash
npm install
npm run foundry -- agents                 # detect agents + AGY account slots
npm run foundry -- run "add X" --test "npm test"   # inside any git repo with >=1 commit
npm run foundry -- runs                   # history        |  foundry show <id>: steps + timeline
npm run foundry -- pool                   # slot health    |  foundry pool reset [slot]
npm run foundry -- config autonomy approve   # ask before each run's plan executes
npm run foundry -- ui web                 # switch interface (browser mode arrives in Phase 2)
npm test                                  # 36 tests, no real agents needed
```

A run creates `foundry/<id>` as a git worktree with **one commit per write step**; your checkout is never
touched. Review with `git diff <base> <branch>`, merge with `git merge <branch>`.

## How a run works

1. **Head plans.** The head agent (default Claude, `foundry config head <agent>`) gets the task, the agents' strengths and
   the file list, and returns a JSON plan. The kernel validates it strictly (known agents, earlier-only dependencies,
   step cap, must contain a write step); one repair retry, then a built-in fallback plan.
2. **Scheduler runs the steps.** Read-only steps run in parallel (`parallel`, default 3); write steps always run alone,
   in plan order. A failed step skips its dependents.
3. **Kernel verifies.** After writes it runs your `--test` command itself (the head never supplies commands to run).
4. **Head supervises.** A clean run (all done, tests pass, review APPROVE) finishes with no extra head call. Otherwise the
   head sees a digest and may add fix steps (at most `rounds`, default 2) or give up. The kernel has the final word:
   "done" is overridden if tests fail or nothing changed.
5. **Monitoring.** Heartbeats every 20s, stall watcher (`stall`, default 5 min of silence kills the agent), hard timeout per
   step, and all agent process groups die if Foundry exits or is Ctrl-C'd.

## Design

- **AGY = one agent, N slots.** Accounts differ only in login + quota. The pool hands out the least-recently-used free slot
  (so parallel work spreads across accounts), applies exponential cooldowns on quota errors (5m → 2h), takes a slot out on
  login errors until `foundry pool reset`, and persists this in SQLite across runs.
- **Safety by construction.** Adapters force explicit sandbox/permission modes; no bypass flags are ever passed. `read`
  steps cannot edit. Every run is in its own worktree.
- **State.** `~/.local/share/foundry/foundry.db` (runs, steps, an append-only event log that the Phase 2 UI will stream, slot health).
- Packages: `packages/core` (engine, pool, store, plan, adapters, runner, worktree, config) and `packages/cli`.

## Known limitations

- A slot runs one job at a time, so two parallel steps assigned to the same single-slot agent (e.g. Claude) queue.
- The head tends to plan small tasks sequentially; parallelism appears when the task has independent research/review parts.
- Runs are not resumable: an interrupted run is marked `interrupted` and keeps its branch/commits.
- Strengths shown to the head are static defaults (Phase 3: measured calibration).
- Linux only so far; type-stripping needs Node >= 24. `node:sqlite` is used (no native deps).
