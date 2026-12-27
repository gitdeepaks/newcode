# Evals

A measured pass rate for the coding agent, so each sprint day can show what it
changed. Day 1.5 of `docs/next_level.md` defines this harness (v0); Day 15
extends it to 10 tasks, headless `newcode run` and CI.

## Run it

```bash
bun run eval                                   # all tasks, cheap default model
bun run eval --model claude-sonnet-5-5         # a checkpoint run
bun run eval --task long-file --no-append      # one task, results not recorded
bun run eval --max-output-tokens 1024          # cap output below the model's own limit
bun run eval --checks on --checks off --runs 20 --task coupon-expiry   # with and without the project's checks
```

Runs call real models on the keys in the root `.env`, so they cost money.
Use the cheap default (`claude-haiku-5-5`) for everyday runs. Sonnet runs only
at the D1.5 baseline and the D2, D4, D8 and D12 checkpoints.

`--checks off` runs the agent as for a user who answered "Never": nothing is
checked when it stops, and the prompt asks it to verify its work itself. The
outcome of a single run is partly luck, so compare the two
with `--runs`.

Each run appends a section to `docs/results.md`: one row per model, then
per-task and per-request detail (tokens, Anthropic rate-limit headers, the
tool calls each request made). With `--runs` above 1, it holds one row per task
and setting instead. Raw JSON goes to `evals/.runs/` (ignored).

## How a run works

For each task, the harness:

1. copies `fixture/` into a temp dir and commits it to a fresh git repo;
2. drives `createCodingAgent()` with the real model, the way the CLI does:
   each request ends at its tool calls, the tools run locally through
   `createRunTool`, one at a time, and the next request carries their results. Requests
   stream, go through `buildModelContext` and compact older history at the
   context budget, as the chat route does. When the agent stops after changing
   files, the fixture's own lint, typecheck and test scripts run and a failure
   goes back to it, as in the CLI (ADR-0015). A task with `turns` gets its next
   prompt when the agent finishes the one before;
3. writes the agent's final reply to `answerFile`, if the task has one;
4. copies `checks/` over the work dir, so the agent can neither see nor edit
   the files that grade it, then runs `testCommand`. Exit 0 is a pass.

A 429 is retried after `retry-after` (up to 4 attempts per request) so tasks
can finish and every 429 is counted; the product fails the turn instead.

## Real failed edits

Each run also keeps every edit an exact matcher would have failed, with the
file as the model saw it (`editCases` in the raw JSON). To add new ones to the
edit engine's fixture of real cases, run
`bun run evals/src/collect-edit-cases.ts`. A new case expects what the engine
did in the run, so review each one in the pull request.

## Add a task

Create `evals/tasks/<id>/` with:

- `task.json`: `id` (the directory name), `title`, `prompt` (or `turns`, a
  list of prompts sent one after the other), `mode`
  (`build` or `plan`), `testCommand` (argv, no shell), and optionally
  `targets` (defects it exercises, e.g. `"C1"`), `maxRequests`, `timeoutMs`,
  `testTimeoutMs`, `answerFile`, `contextBudgetTokens` (a smaller context
  budget, so a short task still compacts), `solutionDeletes` (fixture files
  the solution removes), `remote` (the work dir gets `origin`, a bare
  repository next to it, for tasks that push), `allowsSecretFiles` (the agent
  may read files such as `.env`; without it the eval says no, and "once" to
  every other question) and `solutionCommands` (commands
  that finish the solution, such as a commit and a push). `src/task.ts` holds
  the schema.
- `fixture/`: the repo the agent works in.
- `checks/`: hidden test files copied in just before scoring.
- `solution/`: a reference answer, copied over the fixture by the tests.

`bun test` checks every task loads, fails on its untouched fixture, and passes
with its solution. The root `bunfig.toml` keeps fixture tests out of the
repo's own test run.
