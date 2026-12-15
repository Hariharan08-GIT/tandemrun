# How Tandemrun works

## The cast

- **Agents** are command-line coding assistants you already have. Built in: Claude Code, Codex and AGY. You can add more with a [JSON file](agents.md).
- **Slots** are the accounts of one agent. AGY, for example, can be signed in with five Google accounts that share one "brain" and differ only in quota. Tandemrun treats them as *one agent with five slots*: it spreads parallel work across free slots, backs off exponentially from one that runs out of quota (5 min, 10, 20 … up to 2 h), takes a logged-out one out of rotation until you sign in again, and remembers all of this between runs.
- **The head** is the agent (Claude by default, changeable) that plans the work and supervises it. It may also do steps itself.
- **The kernel** is plain code, not an AI. It enforces the things that must not depend on an AI's judgement: timeouts, killing stuck agents, sandbox/permission modes, git isolation, running your tests, and the final verdict.

## What happens in a run

1. **Isolate.** Tandemrun creates a git *worktree* on a new branch `tandemrun/<id>`. Your checkout is never touched.
2. **Set up.** If the project has a lockfile and no `node_modules`, the worktree gets one install (`npm ci`, `pnpm install`, …). Failure here is a warning, not fatal.
3. **Plan.** The head receives your task, the project's top-level files, what each agent is good at (your descriptions plus [measured scores](configuration.md#calibration) if you calibrated), and your house rules. It replies with a JSON plan: steps, who does each, which earlier steps it needs. The kernel validates the plan strictly (known agents, no forward dependencies, step cap, at least one editing step, no read-only steps for edit-only agents). An invalid plan gets one repair attempt, then a built-in research → build → review plan is used.
4. **Execute.** Read-only steps (research, review) run in parallel; steps that edit files run strictly one at a time, in plan order. Each editing step is committed on the branch, so you can step back through the history.
5. **Verify.** The kernel runs your test command itself (the head never supplies commands to run).
6. **Supervise.** A clean run (all steps done, tests pass, review says APPROVE) ends without another head call. Otherwise the head sees a digest and may add fix steps (up to `maxRounds`) or give up. **The kernel has the final word**: "done" is overridden if tests fail or nothing changed.
7. **Hand over.** You review the diff and merge, or discard.

## Watching what each agent does

While a step runs, its card shows a live "now" line, such as *Reading src/app.ts*, *Searching for "login"*, *Running npm test* or *Editing math.js*, and the agent's latest words. A timeline of everything it did stays on the card after the step finishes, and `tandemrun run` prints the same lines in the terminal. Paths are shown relative to the project. Built-in agents report their tool calls; a [custom agent](agents.md) shows its latest output text instead.

## Things Tandemrun watches for

- An agent that stays silent too long is stopped (`stallMin`); every step has a hard timeout (`stageTimeoutMin`).
- An agent that says it edited files but did not is flagged **"reported success but changed no files"**, and the head is told.
- Quota and login problems fail over to the next slot automatically.
- If Tandemrun itself exits (or you press Ctrl-C), every agent process it started is killed.

## Read-only vs. editing

Every step is either `read` or `write`. For built-in agents Tandemrun passes the agent's own sandbox/permission flags for each mode (e.g. Codex `--sandbox read-only` vs `workspace-write`, AGY `--mode plan` vs `accept-edits` plus `--sandbox`, Claude's tool allow-list). **Tandemrun never passes a flag that disables an agent's permission checks.** For [custom agents](agents.md) the definition states how read-only is enforced — or says it cannot be, in which case the agent only receives editing steps.

## Agents, accounts and what gets detected

On start, and again whenever you ask, Tandemrun looks for the built-in agents on your `PATH`: `claude`, `codex` and `agy` (plus any custom agents you defined). Nothing is installed or changed for you. If none is found, `tandemrun doctor` and the terminal session say what to install; the browser notices an agent installed while it runs, within a few seconds.

**Several accounts of one agent** are called *slots*. They let a run keep going when one account hits its quota or needs a login (the next slot takes over, and the cooling one is skipped for a while).
- **AGY:** with the `agy-account` wrapper, every account folder in `~/.gemini-accounts` becomes a slot (account 1 is the primary). Without the wrapper, plain `agy` is one slot.
- **Claude Code and Codex:** one slot each, because each CLI signs in once per computer.
- **Any agent, via a custom agent file:** list up to ten `slots`, each with its own environment variables (for example a different config folder per account). See [custom agents](agents.md).

## Trusting a folder

The first time agents are asked to work in a folder, Tandemrun asks whether you trust it. Trust covers that folder and everything inside it, is stored in your settings, and can be switched off (`requireTrust`). Trust does not weaken the other protections: agents still work on a separate git branch in a hidden worktree, and only you merge (except in brand-new empty projects).

## Where things live

| What | Where |
|---|---|
| Settings | `~/.config/tandemrun/config.json` |
| Custom agents | `~/.config/tandemrun/agents/*.json` |
| Runs, events, calibration, account health | `~/.local/share/tandemrun/tandemrun.db` (SQLite) |
| A run's work | branch `tandemrun/<id>`, checked out at `<project>/.tandemrun/worktrees/<id>` (git-ignored) |

Override the first two with `TANDEMRUN_HOME` and the data folder with `TANDEMRUN_DATA`.
