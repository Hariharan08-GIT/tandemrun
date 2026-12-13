# Foundry

One head agent coordinating many coding agents (Claude Code, AGY, Codex) from a single prompt.
Interface is your choice and switchable any time: **terminal or browser** (`foundry ui cli|web`).

## Status: Phase 3 complete (customization + calibration)

| Phase | Scope | State |
|---|---|---|
| 0 | Adapters, normalized events, worktrees, scripted pipeline, CLI | done |
| 1 | Head agent loop, watcher, quota pool + cooldowns, SQLite state | done |
| 2 | Local daemon + Next.js browser UI (Home / Run / Result / Advanced) | done |
| 3 | Per-agent model/effort, house rules, editable strengths, presets, measured calibration | **done** |
| 4 | Polish for other users: onboarding, docs, macOS, plugin format | next |

## Try it

```bash
npm install
npm run foundry -- agents                 # detect agents + AGY account slots
npm run foundry -- run "add X"            # inside any git repo with >=1 commit; tests are auto-detected
npm run foundry -- runs                   # history        |  foundry show <id>: steps + timeline
npm run foundry -- pool                   # slot health    |  foundry pool reset [slot]
npm run foundry -- config autonomy approve   # ask before each run's plan executes
npm run foundry -- web                    # browser interface (first run builds it, ~30s); opens http://localhost:4318
npm run foundry -- ui web|cli             # choose what plain `foundry` starts (switch any time)
npm run foundry -- calibrate [--full]     # measure your agents (a few minutes, uses some quota); `scores` shows the table
npm run foundry -- preset fast|balanced|thorough
npm run foundry -- config model.claude opus   # also effort.<agent>, rules.global, rules.<agent>, strength.<agent>, calibration on|off
npm test                                  # 92 tests, no real agents needed
```

A run creates `foundry/<id>` as a git worktree with **one commit per write step**; your checkout is never
touched. Review with `git diff <base> <branch>`, merge with `git merge <branch>`.

## Two interfaces, one engine

- **Terminal** (`foundry`, `foundry run "<task>"`): prompt, live progress, plan approval via y/N. Type `:web` at the prompt to jump to the browser.
- **Browser** (`foundry web`): one prompt box. Live run screen with a lane per agent, a plain-English status line, Stop, plan approval,
  then a result card with the diff and **Merge changes** / **Discard**. If the folder isn't a git project the UI offers to set it up.
  *Advanced* has the interface switch, autonomy (just run / ask me first), head + roles, limits, and per-account health with Retry.
- Both share one SQLite database, so a run started in the terminal shows up live in the browser (and vice versa); stop/approve only
  work from the process that owns the run.
- Layout: `packages/daemon` (dependency-free HTTP API + SSE, 127.0.0.1:4317) and `packages/web` (Next.js, 127.0.0.1:4318).
  `foundry web` builds the UI on first run and rebuilds it when its sources change.

**Browser safety.** The daemon binds to localhost only and rejects unexpected `Host` headers (DNS rebinding), unknown `Origin`s
(CSRF) and non-JSON mutations. Tests are auto-detected and run by the kernel; the head never supplies commands. Merging refuses if
tracked files have uncommitted changes, and git itself refuses if an untracked file would be overwritten.

## Customizing (all optional: the defaults work)

Everything is in the browser (*Advanced*) or `foundry config`; each change applies to the next run.

- **Model and effort per agent.** Claude `--model/--effort`, AGY `--model/--effort` (its model list is fetched live from `agy models`),
  Codex `--model` and `-c model_reasoning_effort`. Empty = the CLI's own default. Values are validated (letters/digits/`._:/-`, never a leading dash)
  and re-checked in the adapters, so a setting can never become a command-line flag.
- **House rules.** Text added to every step for every agent (e.g. "use TypeScript, add a test for each fix"), plus optional rules only for the
  head's planning and rules only for one agent. Agent-specific rules go only to that agent.
- **Strengths.** The text the head is told about each agent (used when nothing has been measured).
- **Presets.** *Fast & light* (low effort, 1 fix round), *Balanced* (CLI defaults), *Thorough* (high effort, 3 rounds, longer timeouts).
  A preset sets effort and limits and keeps your model choices; touching a field shows "custom".

## Calibration: what your agents are actually good at

`foundry calibrate` (or *Advanced → Calibration*) gives each agent small tasks in throw-away folders, through the same sandboxed adapters as real runs:

| Skill | Quick (1 each) | Full adds |
|---|---|---|
| Coding (spec → code, hidden tests) | Roman numerals | expression evaluator with precedence traps |
| Bug fixing | pagination (3 bugs) | date maths (leap years, month clamping, UTC) |
| Research (known answers) | outdated docs vs. real config | override chain computed to a number; call-path tracing |
| Review (verdict + named bug) | off-by-one | subtle sort bug the tests miss; approving a correct change |

Scores come from **hidden tests and known answers, never an LLM judge**, and are normalised against the untouched starter. Every task ships a
reference solution that the test-suite proves scores 100% (and the starter 0%), so the benchmarks themselves are tested.
Results are stored with the model/effort they were measured under; change a model and the scores are flagged *out of date*.
The head's planning prompt includes a "measured here: code 95%, …" line per agent and is told to prefer the higher scorer; the fallback plan
picks the best measured agent per role. Switch it off with `foundry config calibration off`.
UI design quality is deliberately **not** scored — it needs human judgement, so the "Claude does UI" hint stays a configurable text.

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
- Calibration is a sample, not a verdict: the quick set is a sanity check (most agents ace it); use *Full* for tasks that separate agents. Scores are per model/effort setting.
- Settings are global (per machine), not per project yet.
- Strengths shown to the head are static defaults (Phase 3: measured calibration).
- Fixed local ports (4317 API, 4318 UI); a second `foundry web` reuses the running instance instead of starting another.
- Closing `foundry web` stops runs it owns (they're marked `interrupted`; branches are kept). Run it in tmux for long jobs.
- Dependencies: if the project has a lockfile and no `node_modules`, the worktree gets one `npm ci`/`pnpm install` before planning.
  Other ecosystems (venv, etc.) are not set up automatically yet.
- Linux only so far; type-stripping needs Node >= 24. `node:sqlite` is used (no native deps).
