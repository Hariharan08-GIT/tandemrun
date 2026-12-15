# Contributing to Tandemrun

Thank you for helping! Tandemrun is small enough to read in an afternoon, and every kind of contribution is welcome: bug reports, docs, tests, custom-agent recipes, design feedback and code. You do not need to be an expert, and a good bug report is worth as much as a patch.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Contributions are licensed under the project's [MIT license](LICENSE).

**Contents:** [Ways to help](#ways-to-help) · [Set up](#set-up) · [How the code is laid out](#how-the-code-is-laid-out) · [Everyday commands](#everyday-commands) · [Testing](#testing) · [Code rules](#code-rules) · [Pull requests](#pull-requests) · [Review](#review) · [Security](#security) · [Releases](#releases-maintainers)

## Ways to help

| I want to… | Do this |
|---|---|
| Report a bug | Open an issue with the output of `tandemrun doctor` (remove anything private). A screenshot helps for interface bugs. |
| Suggest something | Open a feature request. Say what you were trying to do, not only what you want built. |
| Fix a typo or improve docs | Edit the file on GitHub and open a pull request. No setup needed. |
| Add support for another coding agent | Add a recipe in `examples/agents/` (see [below](#adding-an-agent-recipe)). |
| Pick up something to build | Look for issues labelled `good first issue` or `help wanted`. Comment so nobody duplicates the work. |
| Report a security problem | **Do not open a public issue.** See [SECURITY.md](SECURITY.md). |

For anything bigger than a small fix, please open an issue first so we can agree on the approach before you spend time on it.

## Set up

You need **Node 24+** and **git**. Real coding agents are only needed to try things end to end: the test suite uses scripted fake agents.

```bash
git clone https://github.com/radheshpai87/tandemrun.git
cd tandemrun
npm install
npm test             # no agents or accounts needed
npm run typecheck    # engine, daemon, CLI and the Next.js app
```

If you forked the repository, clone your fork instead and add this one as `upstream`.

Tests create commits in temporary repositories, so git needs an identity. If you see "Please tell me who you are", run `git config --global user.name "you"` and `git config --global user.email "you@example.invalid"` (any address works).

## How the code is laid out

| Path | What lives there |
|---|---|
| `packages/core` | The engine: agent adapters, quota pool, planning and validation, merge, calibration, doctor, project config, SQLite store |
| `packages/daemon` | Dependency-free local HTTP API and event stream |
| `packages/cli` | The `tandemrun` command: subcommands, the interactive session (`shell.ts`) and the terminal look (`ui.ts`) |
| `packages/web` | The Next.js browser interface |
| `scripts/` | Building and smoke-testing the npm package |
| `docs/` | User documentation (keep it honest: say what a feature does *not* do) |
| `examples/` | Example agent definitions and project config |

The engine is TypeScript that Node runs directly (type stripping), so only *erasable* syntax is allowed: no `enum`, no constructor parameter properties, no `namespace`. `npm run typecheck` enforces this.

## Everyday commands

```bash
npm run tandemrun -- doctor        # run the CLI from source
npm run tandemrun -- shell         # the interactive terminal session
npm run tandemrun -- web           # browser interface (ports 4317 and 4318)
npm run dev -w @tandemrun/web      # work on the interface with hot reload
npm run build:package              # build exactly what is published to npm
npm run smoke:package              # install that build into a temp folder and start it
```

If you already run Tandemrun yourself, it holds ports 4317/4318. Stop it, or use other ports, before starting a development copy so the two cannot mix up your runs.

## Testing

`npm test` runs everything with Node's built-in test runner (no extra tools). It currently covers the engine, the daemon API, the web helpers and the CLI.

**Every behaviour change needs a test.** A bug fix needs a test that fails without the fix.

- **Prefer real behaviour over mocks.** Tests use real git repositories in temp folders and real subprocesses. The scripted fake agents in `packages/core/test/helpers.ts` make that cheap: they can write files, fail, hit quota limits, stall or narrate, without any real agent.
- **Engine** tests go in `packages/core/test/`. **API** tests (real HTTP against a real daemon) go in `packages/daemon/test/`. **CLI and terminal UI** tests go in `packages/cli/test/`, and spawn the real command, for example to prove that `tandemrun doctor` explains what to install when no agent is found.
- **Never touch your own settings or data in a test.** Point `TANDEMRUN_DATA` and `HOME` at a temp folder (see the existing tests).
- **Interface changes** also need a manual check: run the app, try the change, and if it is visual, check it at a narrow (phone) width and with the keyboard only. New pages should pass an automated accessibility check (axe).
- **Terminal UI changes:** run the command in a real terminal at a width of 80 and of 120 columns, and with `NO_COLOR=1`. Output that is not a terminal (a pipe or a file) must stay plain text.

Before you open a pull request, all of these must pass:

```bash
npm run typecheck && npm test
```

CI runs the same checks, builds the npm package, and installs it to make sure it starts.

## Code rules

- **Safety first.** Tandemrun must never pass an agent a flag that disables its permission checks (such as `--dangerously-skip-permissions` or `--full-auto`). Values that reach a command line must be validated. If your change touches adapters, config validation, the merge code or the daemon's request checks, say in the pull request how it keeps this true.
- **The AI proposes, plain code decides.** Timeouts, stuck-agent detection, running the tests and the final verdict are enforced by ordinary code. The head agent can plan, but it must never be able to declare success over failing tests.
- **Honest docs and messages.** Say what a feature does not do. If something is untested on a platform, say so. Error messages should tell the person what to do next.
- **Keep it small and readable.** There is no formatter to run: match the style of the file you are in. No new dependency without a good reason (the engine and daemon have none on purpose).
- **Plain language in the interface.** The people using this may not be programmers.

## Pull requests

1. Fork, then create a branch from `main` (`fix/short-name` or `feat/short-name`).
2. Make one focused change. Small pull requests are reviewed faster and merged sooner.
3. Add or update tests and docs, and add a line to `CHANGELOG.md` under an "Unreleased" heading if users will notice the change.
4. Run `npm run typecheck && npm test`.
5. Open the pull request and fill in the template. Explain *why*, not just what. Link the issue it closes (`Closes #123`).

**Commit messages** use a short prefix, then a plain sentence in the imperative:

```
feat(cli): add /settings menus to the interactive session
fix(engine): keep the branch when a run is stopped
docs: explain what happens when no agent is installed
test: cover merge conflicts
```

Prefixes in use: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `release`. Please do not add `Co-Authored-By` lines or tool-generated footers to commits.

## Review

Every pull request needs the CI checks green and a review from a maintainer before it is merged. Automated review assistants may also comment: treat their notes as suggestions from a fast but fallible colleague. Fix the real ones, and reply when you disagree. A maintainer makes the final call.

What reviewers look for, in order: does it keep users' files safe, is it tested, is it simple, is it documented.

## Adding an agent recipe

Working definitions for specific CLIs are very welcome in `examples/agents/`. Please only submit one you have actually run: `tandemrun agent check <id>` must pass. Note the CLI version you used and any quirks. See [docs/agents.md](docs/agents.md).

## Security

Never put real secrets, tokens or private code in issues, pull requests, tests or fixtures. If you find a vulnerability, report it privately as described in [SECURITY.md](SECURITY.md). The threat model, including what Tandemrun does not protect against, is in [docs/security.md](docs/security.md).

## Releases (maintainers)

1. Update the version in the root and every `packages/*/package.json`, and add the release to `CHANGELOG.md`.
2. `npm run typecheck && npm test && npm run build:package && npm run smoke:package`.
3. Commit (`release: x.y.z`), push, and wait for CI to pass.
4. Tag `vx.y.z`. The release workflow re-checks everything, then publishes to npm with provenance (it skips publishing if that version already exists).
5. Create the GitHub release from the changelog entry.

Thank you for making Tandemrun better.
