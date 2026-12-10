# Day 1.5 handoff: eval baseline v0

Written 2026-12-10, end of Day 1.5. Claims below were true at commit `74cc4fc`
on `sprint/d1.5-eval-baseline`; re-check them before relying on them.

## State

- Branch `sprint/d1.5-eval-baseline`, PR to `master` open (see below for
  the commits). `bun run verify` passes: 81 tests, both builds.
- Scope: `docs/next_level.md` §6 Day 1.5. All six "Must ship" items landed:
  - `evals/` is a workspace package (`@newcode/evals`); `bun run eval` runs
    it. `evals/README.md` explains the flags, the loop, and how to add a task.
  - Five tasks: `fix-failing-test`, `rename-across-files`, `long-file`
    (C2), `shapes-perimeter` (C1, the last step comes after many tool
    calls) and `config-question` (plan mode). Hidden `checks/` grade each
    task; a test proves every task fails untouched and passes with its
    `solution/`.
  - The runner drives `createCodingAgent()` with the real model and runs
    tools through `createRunTool`, like the CLI. Every request goes through
    `pruneAgentContext`, the context step moved out of `chat.ts` (no
    behaviour change).
  - Each run appends to `docs/results.md`: pass rate, tokens (uncached
    too), cost, wall time, 429s, `length` stops, Anthropic's remaining-token
    headers and the tool calls of every model call. Raw JSON goes to the
    ignored `evals/.runs/`.
  - Cheap default model `claude-haiku-4-5`; Sonnet only at checkpoints.
  - The 429 check ran (below).
- Commits: `53a3274` refactor(server): share the context window step,
  `3047a62` test(root): eval fixtures and runner, `74cc4fc` fix(root): read
  every agent step in the eval runner, then the results and this handoff.

## Baseline (`docs/results.md`, commit `74cc4fc`)

| Model | Max output | Passed | Uncached input | Cost | 429s | `length` stops |
| --- | --- | --- | --- | --- | --- | --- |
| Sonnet 4.6 | 1,024 | 3/5 | 150k of 383k | $0.79 | 0 | 1 |
| Haiku 4.5 | 1,024 | 2/5 | 444k | $0.62 | 0 | 22 |
| Sonnet 4.6 | 128,000 | 3/5 | 154k of 380k | $0.80 | 0 | 0 |

Every model fails `long-file` and `shapes-perimeter`; Sonnet passes the
other three, Haiku passes `config-question` and `rename-across-files`.
One run per task, so expect noise of about one task between runs (an earlier
run on a buggy runner had Sonnet at 128,000 failing `config-question`).

## Findings

1. **The 429 check can't separate the theories on this tier.** No run saw
   a 429. The account's limits are 10,000,000 input and 2,000,000 output
   tokens per minute (`anthropic-ratelimit-*-limit` headers), and the
   lowest remaining headroom was about 9,997,000 and 1,999,000. Uncached
   input was about 1.2k tokens per call (Sonnet) and 3.2k (Haiku). Lifting
   the cap to 128,000 changed neither 429s nor the pass rate. The 1,024 cap
   only truncates output; Day 2 should drop it as planned.
2. **C1 is the main failure, more than C2.** With 128,000 output tokens,
   Sonnet never wrote `src/states.ts`: it repeated the same three-request
   cycle (read the same three files, glob for tests, list the directory) 20
   times. On `shapes-perimeter` it made 162 `read_file` calls and no edits.
   `pruneAgentContext` drops tool results older than the last two messages,
   so the model keeps re-reading what it just read. Follow-up runs on
   `long-file` (added after the handoff): raising the 12-message window to
   200 changed nothing, while turning tool-result pruning off ended the
   re-reads, after which the 1,024 cap cut off every write. Day 2's
   `buildModelContext` is the fix, then the per-model output limits.
3. **C2 is real for Haiku.** On `long-file`, 20 of Haiku's model calls
   stopped at exactly 1,024 output tokens, each a `write_file` cut off before
   its `content`.
4. **A cut-off tool call makes the agent loop on its own.** The SDK answers
   a call with invalid input with its own error, so every call has a result
   and `ToolLoopAgent` runs another step, up to `stepCountIs(10)`, inside
   one request. The chat route does the same, and the CLI then resends
   automatically. One user request can be 10 truncated model calls.
5. **`bash` is not confined to the workspace.** On `fix-failing-test`
   Haiku ran `cd / && bun test`, a test run from the filesystem root. No
   model call in that task took over 20s, yet the task took 7m 50s, so the
   time went into tool runs.
   Day 6 (C7, permissions) should cover it.
6. **Sonnet gets prompt-cache reads without asking.** About 60% of its input
   was cache reads. The registry had no cached price for Anthropic models,
   so the cost column billed reads at the full input rate (and left cache
   writes out), reporting $1.40 per Sonnet run. Fixed after this handoff:
   the registry now has Anthropic cache-read and cache-write prices, and the
   recomputed Sonnet costs are $0.79 and $0.80.

## Harness notes

- Fixed during the day (`74cc4fc`): in `ai` v7, `result.response.messages`
  holds only the last step's messages while `result.toolCalls` lists every
  step's calls. The runner now reads `result.steps` (`summarizeSteps`), keeps
  going when the last step's calls all have results (the CLI's
  `lastAssistantMessageIsCompleteWithToolCalls`), and caps a task at 100
  model calls. Regression tests replay the failure with `MockLanguageModelV4`.
- The harness retries a 429 after `retry-after` (4 attempts); the product
  fails the turn. It never triggered.
- `bun test` at the root skips `evals/tasks/**` through `bunfig.toml`
  (checked on Bun 1.4.5 and 1.3.13).
- The agent's `bash` tool inherits the harness's environment, API keys
  included (C8). The test command does not: `scoreTask` passes only `PATH`,
  `HOME` and `TMPDIR`.

## Next

- Merge the PR, then mark Day 1.5 complete in `docs/next_level.md`.
- Day 2 (agent loop). Re-run `bun run eval --model claude-sonnet-4-6` at the
  end of the day and compare with the 1,024 row above; `shapes-perimeter`
  and `long-file` are the tasks `buildModelContext` should flip. Fix the
  `server.ts` comment about `max_tokens` and ITPM in the Day 2 PR.
