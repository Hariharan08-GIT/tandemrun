# Security model

Tandemrun runs AI agents that read and write code on your machine, sometimes unattended. This page says plainly what it protects, what it does not, and how to stay safe.

## What Tandemrun does for you

- **Your checkout is never edited by an agent.** Every run happens in a separate git worktree on its own branch. Your files change only when *you* press Merge (and merge refuses if tracked files have uncommitted changes, or if git would overwrite an untracked file of yours).
- **Agents get their own sandbox settings, and Tandemrun never turns them off.** Built-in adapters pass explicit modes for each step (Codex `--sandbox read-only|workspace-write`; AGY `--sandbox` with `--mode plan|accept-edits`; Claude's tool allow-list). No adapter ever passes a "skip permissions" / "bypass" flag, and tests assert that.
- **Read-only steps cannot edit** (for built-in agents; for custom agents it depends on the declaration, see below).
- **Hard limits are enforced by code, not by an AI**: per-step timeout, stall detection, process-group kill (also when Tandemrun exits or is interrupted), step cap, fix-round cap.
- **The AI never chooses what runs on your machine.** The head's plan is validated against a strict schema, and it cannot supply shell commands: the test command comes from you, `.tandemrun.json`, or auto-detection.
- **Settings that reach a command line are validated** (model names, effort values) and re-checked in the adapters, so a setting cannot become a flag.
- **The browser interface is locked to your machine.** The API and UI bind to `127.0.0.1` only; the API rejects unexpected `Host` headers (DNS rebinding), unknown `Origin`s and non-JSON writes (cross-site requests), so another website you visit cannot drive your agents.

## What Tandemrun does *not* do

- **It is not a sandbox for agents beyond what their own CLI provides.** Codex and AGY run in their own sandboxes. Claude Code is restricted to a tool allow-list per step, but an agent can still read files your user can read. Assume an agent could read anything in your home folder and could be tricked (by text in the repository, a web page it reads, or a file) into doing something you did not intend. Isolation from *your checkout* is real; isolation from *your machine* is only as good as each agent's own sandbox.
- **It does not sandbox your test and setup commands.** `npm test`, `npm ci`, a `.tandemrun.json` `test`/`setup`, or an auto-detected command run with your permissions, just as if you typed them. They can run code from the repository and its dependencies, and they run in the worktree *after* agents have edited it. **Only run Tandemrun on repositories you would be willing to run the tests of yourself.** A `.tandemrun.json` from an untrusted repository can name any command; review it first. It cannot change autonomy, models, ports or the interface.
- **Custom agents run with your permissions** and any isolation beyond that is up to their CLI. `read` in a custom agent definition is *your statement* that those flags enforce read-only; Tandemrun cannot check it. Use `null` if unsure. Commands may not start with a shell (so prompt text can never be interpreted as shell code), but the agent program itself is trusted completely.
- **Unattended mode trusts the plan.** With "Just run it", the agents act without asking. If that makes you uneasy, choose **Ask me first**, which shows the plan and waits.
- **Secrets.** Tandemrun does not copy your credentials anywhere and sends nothing to any service itself; the agents you use do talk to their providers. Task text, file contents and test output are given to those agents. The calibration folder and run data live under your data folder.

## Practical advice

1. Use **Ask me first** on code you care about until you trust the results.
2. Read the diff before merging. The review step is an AI's opinion, not a guarantee.
3. Don't run Tandemrun on a repository you don't trust, and read its `.tandemrun.json` and `package.json` scripts first.
4. Keep secrets out of the project folder (use your normal secret manager); agents can read what's there.
5. Only install custom agents you trust.
6. Leave the ports local. Don't forward 4317/4318 or put them behind a proxy: the interface has no login.

## Reporting a problem

Open an issue describing what happened and, if relevant, the contents of `tandemrun doctor`. Please don't include secrets or private code.
