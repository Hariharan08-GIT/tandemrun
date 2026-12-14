# Troubleshooting

Start with **`tandemrun doctor`** (or Advanced → Health check). It names the problem and the fix.

## An agent isn't found
- `tandemrun agents` lists what Tandemrun can see. The agent's program must be on your `PATH` *in the terminal where you start Tandemrun* (or, for the background service, the PATH at the moment you ran `tandemrun service install`; re-run it after changing your PATH).
- Custom agent: `tandemrun agent check <id>`. A file with an error is listed under *Custom agents* with the reason.

## An agent is installed but "needs login" / fails the test
Sign in once by running the agent by hand in a terminal. Then **Test my agents** (Home onboarding or Advanced → Health) or `tandemrun ping --all`. If an account was marked logged-out, clear it with `tandemrun pool reset <slot>` or *Retry now* in Advanced → Accounts.

## "Out of quota" / an account is cooling down
Tandemrun switches to another account of the same agent automatically. If every account is cooling, the step fails with the time it will be back. Wait, or press *Retry now*.

## A run says "reported success but changed no files"
The agent claimed to be done but changed nothing (often because it tried a command that was blocked). The head is told and usually retries, possibly with a different agent. If it keeps happening with one agent, edit its rules (Advanced → that agent's card), try a different model, or run `tandemrun calibrate` to see how it measures.

## "head could not produce a valid decision/plan"
The planner replied with something that wasn't valid JSON for the schema (twice). Tandemrun falls back to a built-in plan for the plan, and gives up for a decision. Try again, pick a different head (Advanced), or raise effort (*Thorough* preset).

## Tests fail in the worktree but pass for me
A fresh worktree has no `node_modules`, virtualenv or build output. Tandemrun installs Node dependencies when there's a lockfile; for anything else put the right command in `.tandemrun.json` as `"setup"`. Environment files (`.env`) are not in git, so they are not in the worktree either.

## Merge refused
- *Uncommitted changes*: commit or stash your tracked changes, then merge.
- *Conflict*: your branch moved on. Nothing was merged; the run's branch is kept: `git merge tandemrun/<id>` and resolve by hand, or ask Tandemrun for a new run.

## `tandemrun web` problems
- **Port in use**: Tandemrun needs 4317 and 4318 on `127.0.0.1`. `tandemrun doctor` tells you which is taken. A second `tandemrun web` reuses the running one instead of failing.
- **The interface looks old after an update**: it rebuilds itself when its sources change ("Update found: building…").
- **Runs stop when I close the terminal**: they're owned by that process. Use `tandemrun service install`, or run it inside tmux. Interrupted runs are marked *interrupted* and keep their branch.

## Node / install
- Needs Node 24+. `pnpm` is not used (npm workspaces). If your Node manager picks a different version in this folder, check `node --version`.
- `tandemrun: command not found` → run `npm link` in the repository, or use `npm run tandemrun -- …`.

## macOS / Windows
macOS should work (no Linux-only calls; the background service uses launchd) but has not been tested on a Mac. Windows: use WSL2. Reports and fixes are welcome.

## Still stuck
Run `tandemrun doctor`, then `tandemrun show <run-id>` for a run's timeline. The run's events are in the database under your data folder.
