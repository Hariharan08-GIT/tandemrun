# Configuration

Everything has a sensible default. Change things in the browser (**Advanced**) or from the terminal (`tandemrun config <key> <value>`); changes apply to the next run.

## Settings

| Setting | Terminal | What it does |
|---|---|---|
| Interface | `tandemrun ui cli\|web` | What plain `tandemrun` starts. Switch any time. |
| Merge finished work | `config automerge never\|new\|always` | `new` (default): a brand-new, empty project gets the finished files in its folder straight away; an existing project is left for you to review and merge. `always` merges every successful run (skipped, with a reason, if your project has uncommitted changes); `never` always waits for you. Or merge by hand: the **Merge changes** button, or `tandemrun merge <run-id>`. |
| Autonomy | `config autonomy unattended\|approve` | `approve` shows the plan and waits for your OK. Either way agents only work on a branch. |
| Head agent | `config head <agent>` | Who plans and supervises. Must be able to run read-only. |
| Fallback roles | `config research\|build\|review <agent>` | Used only when the head cannot produce a valid plan. |
| Model per agent | `config model.<agent> <name>` | Passed to that agent's CLI. Empty = the CLI's default. Letters, digits and `. _ : / -` only. |
| Effort per agent | `config effort.<agent> <level>` | Claude/AGY: `low … max` (AGY also `none`); Codex: `low\|medium\|high`; custom agents: whatever they declare. |
| House rules | `config rules.global "…"`, `rules.head`, `rules.<agent>` | Text added to every step's instructions (all agents / the planner only / one agent). |
| Strengths | `config strength.<agent> "…"` | What the planner is told each agent is good at. |
| Limits | `config parallel\|rounds\|timeout\|stall <n>` | Parallel read-only steps (default 3), follow-up fix rounds (2), minutes per step (15), minutes of silence before an agent is stopped (5). |
| Calibration | `config calibration on\|off` | Whether measured scores steer planning. |

`tandemrun config` prints everything. The file is `~/.config/tandemrun/config.json`.

### Presets

`tandemrun preset fast|balanced|thorough` (or the cards in Advanced) set effort and limits together and keep your model choices:

| Preset | Effort | Fix rounds | Step timeout | Parallel |
|---|---|---|---|---|
| Fast & light | low | 1 | 8 min | 3 |
| Balanced | each agent's default | 2 | 15 min | 3 |
| Thorough | high | 3 | 30 min | 2 |

Changing any of these by hand shows "custom".

## Per-project settings: `.tandemrun.json`

Put a `.tandemrun.json` in the repository root (`tandemrun init` creates one) and commit it so the whole team shares it:

```json
{
  "test": "npm test",
  "setup": "npm ci",
  "rules": "Use TypeScript. Add a test for every behaviour change.",
  "agentRules": { "agy": "Prefer small, focused commits." },
  "head": "claude",
  "roles": { "review": "claude" },
  "maxRounds": 3, "maxParallel": 2, "stageTimeoutMin": 20, "stallMin": 5
}
```

| Key | Meaning |
|---|---|
| `test` | Command the kernel runs to verify the work. `""` = never run tests here. |
| `setup` | Command run once in a fresh worktree before planning. `""` = none. |
| `rules` | House rules for this project, added after your own. |
| `agentRules` | Extra rules for particular agents. |
| `head`, `roles`, `maxRounds`, `maxParallel`, `stageTimeoutMin`, `stallMin` | Override your settings for this project. |

**Test command precedence:** what you typed for this run → `.tandemrun.json` → auto-detected (`npm test` / `pnpm test` / `yarn test` / `bun test`, `go test ./...`, `cargo test`, `python -m pytest -q`, `make test`).

**What a repository may *not* set**: the interface, autonomy, models/effort, ports. Those say how Tandemrun behaves on *your* machine, so unknown or disallowed keys are ignored with a warning shown in the UI. Note that `test` and `setup` are shell commands that run with your permissions, exactly like `npm test` would when you run it yourself, so only run Tandemrun on repositories you would run the tests of. See [security](security.md).

## Calibration

`tandemrun calibrate` (quick: 4 tasks per agent) or `tandemrun calibrate --full` (11 tasks; an edit-only agent is measured only on the 5 that edit files) gives each agent small tasks in throw-away folders, through the same sandboxed adapters as real runs. It uses real agent calls, so it spends a little quota.

| Skill | Examples |
|---|---|
| Coding | implement a spec with hidden edge-case tests (Roman numerals; an expression evaluator with precedence traps) |
| Bug fixing | fix a buggy helper (pagination; date maths) against hidden tests |
| Research | answer from the code when the docs are outdated; trace a call path; compute a value through a config override chain |
| Review | catch a seeded bug, approve a correct change, find a bug the tests miss |

Scores come from **hidden tests and known answers, never an AI judge**, and are normalised against the untouched starter. They are averaged over the three most recent results per task (agents are noisy). Results are stored with the model and effort used, and are flagged *out of date* if you change them. The planner is told "measured here: coding 100%, review 43% …" and told to prefer the higher scorer; the fallback plan picks the best-measured agent per role. UI design quality is deliberately *not* scored (it needs human judgement).

Treat it as a sample, not a verdict: the quick set is a sanity check that most agents pass. Use `--full`, and re-run occasionally.

## Running in the background

`tandemrun web` runs while its terminal is open. To keep it running (and start at login):

```bash
tandemrun service install --dir ~/code      # --dir = the folder new tasks default to
tandemrun service status
tandemrun service uninstall
tandemrun service print                     # show the file without installing anything
```

Linux writes a **systemd user unit** (`~/.config/systemd/user/tandemrun.service`) and runs `systemctl --user enable --now tandemrun`. macOS writes a **launchd agent** (`~/Library/LaunchAgents/dev.tandemrun.plist`) and runs `launchctl load -w`. The service records your current `PATH` so it can find the agent CLIs. Add `--dry-run` to see what would happen. (macOS: written to spec, not tested on a Mac.)

## Environment variables

| Variable | Effect |
|---|---|
| `TANDEMRUN_HOME` | Config folder (default `~/.config/tandemrun`). |
| `TANDEMRUN_DATA` | Data folder with the database (default `~/.local/share/tandemrun`). |

The browser interface uses fixed local ports **4317** (API) and **4318** (UI), both on `127.0.0.1` only.
