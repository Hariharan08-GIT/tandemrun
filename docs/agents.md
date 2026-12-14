# Custom agents

Any command-line coding agent can join the team with one small JSON file in `~/.config/tandemrun/agents/` (override with `TANDEMRUN_HOME`). No code, no restart of your projects; use **Advanced → Custom agents → Reload agents** (or restart `tandemrun web`).

```bash
tandemrun agent new mycoder --command "mycoder --yes --message {prompt}"   # writes a starting file
tandemrun agent check mycoder                                              # validates it, finds the program, sends one test prompt
tandemrun agent list                                                       # built-in and custom agents, and any file that was rejected
tandemrun agent remove mycoder
```

`agent new` creates a deliberately cautious file: the agent is **edit-only** (`"read": null`). Edit the JSON to describe its read-only mode if it has one.

## A complete example

```json
{
  "id": "streamer",
  "label": "Streamer",
  "detect": "streamer",
  "command": ["streamer", "run", "--json", "{mode_args}", "{model_args}", "{effort_args}"],
  "promptVia": "stdin",
  "read":  ["--sandbox", "read-only"],
  "write": ["--sandbox", "workspace-write"],
  "model":  ["--model", "{model}"],
  "effort": ["--reasoning", "{effort}"],
  "efforts": ["low", "medium", "high"],
  "output": {
    "format": "jsonl",
    "text": { "when": { "type": "message" }, "path": "text" },
    "done": { "when": { "type": "finished" }, "okPath": "status", "okEquals": "success", "textPath": "result" }
  },
  "strengths": "Fast at refactors across many files."
}
```

More templates (plain text output, several accounts) are in [`examples/agents/`](../examples/agents). They are **templates**: replace the command and flags with your CLI's real ones. They are validated by Tandemrun's test-suite for *format*, not against those CLIs.

## Reference

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | 2–20 characters: lowercase letters, digits, `-`, starting with a letter. Cannot be `claude`, `agy` or `codex`. |
| `label` | no | Name shown in the UI. |
| `detect` | yes | The program to look for on `PATH` (or an absolute path). Not found → the agent shows as "not installed". |
| `command` | yes | The program and its arguments, as a list. **Not a shell command line**: each element is one argument. |
| `promptVia` | no | `"arg"` (default): the prompt replaces `{prompt}` in `command`. `"stdin"`: the prompt is written to the program's standard input. |
| `read` | **yes** | Extra arguments that make the agent **strictly read-only**, or `null` if it cannot be. |
| `write` | no | Extra arguments for steps that may edit files. |
| `model` / `effort` | no | Arguments added when you set a model / effort for this agent. May use `{model}` / `{effort}`. |
| `efforts` | no | The effort values the agent accepts (shown as a menu; empty = no effort setting). |
| `output` | no | How to read the answer: `{"format":"text"}` (default) or `jsonl` (below). |
| `env` | no | Environment variables for every run. |
| `slots` | no | Several accounts: `[{"label": "work", "env": {"KEY": "…"}}, …]`. Tandemrun spreads work across them and fails over on quota/login errors, like AGY's accounts. |
| `strengths` | no | What the planner is told this agent is good at (you can edit it later in Advanced). |

**Placeholders** (inside `command`, `read`, `write`, `model`, `effort`): `{prompt}`, `{model}`, `{effort}`, `{cwd}`. Three whole elements are special: `"{mode_args}"`, `"{model_args}"`, `"{effort_args}"` say *where* those argument groups go; without them they are appended at the end.

**Output.**
- `text`: everything the program prints is the answer; **exit code 0 means success**. A non-zero exit whose error text mentions quota/rate limits counts as "out of quota" and triggers failover.
- `jsonl`: one JSON object per line. `text` picks the answer pieces (`when` = fields that must equal these values, `path` = dotted path to the string). `done` marks the end (`okPath` + `okEquals` decide success; `textPath` is the final answer). Lines that are not JSON are ignored.

## Safety rules (enforced when the file is loaded)

- `command` **must not start with a shell** (`sh`, `bash`, `zsh`, `cmd`, `powershell`…). The prompt contains text from your task and repository; handing it to a shell would let that text run as code. Point `command` at the agent's own program or at a script file instead. The prompt is always passed as a single argument or on stdin, never interpreted.
- With `promptVia: "arg"`, `command` must contain `{prompt}`.
- `read` must be present. This is **your declaration** of how read-only is enforced: Tandemrun cannot verify it. Use `null` unless the CLI has a real read-only/sandbox mode. Agents with `read: null` are only given editing steps, can't be the head, and are skipped by the read-only calibration tasks.
- A file that fails validation is ignored and reported (`tandemrun agent list`, Advanced, `tandemrun doctor`); it never stops Tandemrun. A custom agent cannot replace a built-in one.

## What a custom agent does *not* get

Tandemrun's own protections (git worktree isolation, timeouts, stall detection, the test run, the review of changes) apply to every agent. But a custom agent runs **with your user's permissions**, and any sandboxing beyond that is whatever its own CLI provides. Only add agents you trust. See [security](security.md).
