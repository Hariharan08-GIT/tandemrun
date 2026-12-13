# Foundry

One head agent coordinating many coding agents (Claude Code, AGY, Codex) from a single prompt.
Interface is your choice and switchable any time: **terminal or browser** (`foundry ui cli|web`).

## Status: Phase 0 complete (engine spike, terminal only)

| Phase | Scope | State |
|---|---|---|
| 0 | Adapters, normalized events, worktrees, scripted pipeline, CLI | **done** |
| 1 | Head agent loop, watcher, quota pool + cooldowns, SQLite state | next |
| 2 | Browser UI (Next.js): Home / Run / Result | planned |
| 3 | Advanced settings, calibration/benchmarks | planned |
| 4 | Polish for other users: auto-detect, docs, macOS, plugin format | planned |

## Try it

```bash
npm install
npm run foundry -- agents                 # detect agents + AGY account slots
npm run foundry -- ping --all             # tiny live test of every slot
npm run foundry -- run "add X" --test "npm test"   # run inside any git repo (needs >=1 commit)
npm run foundry -- ui web                 # switch interface (browser mode arrives in Phase 2)
npm test                                  # 11 tests, no real agents needed
```

A run creates `foundry/<id>` as a git worktree; **your checkout is never touched**. Review with
`git diff <branch>~1 <branch>`, merge with `git merge <branch>`.

## Design

- **AGY = one agent, N slots.** Accounts differ only in login + quota, so they are slots of a pool; on a quota or login error the next slot is tried.
- **Safety by construction.** Adapters force explicit sandbox/permission modes (`agy --sandbox --mode plan|accept-edits`, `codex --sandbox read-only|workspace-write`, claude tool allow-lists). No bypass flags are ever passed. `read` stages cannot edit.
- **The kernel is plain code**: timeouts (process-group kill), worktree isolation, and the test run are not decided by an LLM.
- Packages: `packages/core` (types, adapters, runner, worktree, pipeline, config) and `packages/cli`.

## Known limitations (Phase 0)

- Stages are scripted (research → build → verify → review); the head agent does not yet plan or react. Phase 1.
- `autonomy: approve` is stored but not enforced yet.
- Failover is "try next slot in order" — no quota tracking, cooldowns or load spreading yet.
- agy in `plan` mode tends to answer with an implementation *plan*; fine for research, odd for trivial prompts.
- Linux only so far; type-stripping needs Node >= 24.
