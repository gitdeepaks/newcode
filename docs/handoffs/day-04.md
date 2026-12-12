# Day 4 handoff: context economy

Written 2026-12-12 on `sprint/d4-context-economy`. Claims below were true at
commit `3bdd397` (plus this docs commit); re-check them before relying on them.

## State

- All "Must ship" items are built and committed; no PR yet.
  1. **Usage**: `Message.usage` and `Session.totalCostUsd`, priced from the
     model registry. This starts migration history (`0_init`, then
     `20261212000000_token_usage`), applied with `bun run db:deploy`.
  2. **Meter**: `ctx 42% · 18.2k tok · $0.07` in the composer's status line,
     from typed message metadata. It uses the provider's own token counts.
  3. **Compaction**: automatic at the context budget, and `/compact`. See
     `docs/adr/0013-compaction-as-a-stored-summary.md`.
  4. **Connection errors and timeouts**: a thrown `fetch` is retried like a
     429. No first byte, or a stream gone quiet, ends as a `timeout` error.
  5. **Harder eval tasks**: `move-module`, `whitespace-edit`, `multi-turn`.
- **One deviation from the plan.** Compaction triggers at the context budget
  (108,800 tokens on Haiku, 120,000 on the larger models), not at 80% of the
  window, and the meter's percentage is of that budget. ADR-0013 says why.
- Also fixed:
  - OpenAI shut `gpt-5-nano` down on 2026-12-11, which silently broke the
    next-prompt suggestions. `gpt-6-luna` replaces it.
  - `Bun.serve`'s default 10 s idle timeout cut off any turn that was silent
    for longer. It is off now.

## Checks run

- `bun run verify` passes (217 tests), including the 200-step synthetic
  session.
- The real chat screen and server routes with live Haiku calls, on an
  **in-memory stand-in for the database**: a tool round trip, the meter,
  automatic compaction, `/compact`, and the turn after each. The session cost
  equalled the sum of its messages' costs.
- Evals (`docs/results.md`): Sonnet 8/8, $1.12. Haiku 7/8, $0.60; the failure
  is explained below and is **not a valid baseline**.

## Not checked

- Anything against a real database: the migrations, the chat flow, the meter
  and `/compact`. Planned on the Neon development database after a reset.

## Why Haiku failed `move-module`

The run is `evals/.runs/2026-12-12T03:42:13.985Z.json`. `loan-label.ts` ended
at `formatPrice({ ce`, a syntax error, and the agent reported success.

**Cause: our eval runner, not the model.** It runs a step's tool calls all at
once (`Promise.all`, `evals/src/run-agent.ts:270`). `edit_file` reads the whole
file, replaces the text, and writes the whole file back, with no lock and no
atomic rename (`packages/ai/src/tools/runners.ts`). In request 19 Haiku made
two edits to `loan-label.ts` in one step, and the two writes overlapped.

- **It was not `length`.** Request 19 finished with `tool-calls` after 255
  output tokens; no request in the run finished with `length`. The tool did
  not accept truncated model output: both edits had complete input.
- **Reproduced.** The same two edits, run through the real `edit_file` 5,000
  times in parallel: one edit lost 4,462 times, a torn file 526 times, both
  applied 12 times. The sampled torn file breaks off at `formatPrice({ ce`,
  where the eval's did: it is the longer write cut at the shorter one's length
  (589 bytes), then 48 NUL bytes up to its own.
  Run one after the other, both edits applied every time. Both calls report
  success in every case.
- **It had already happened once.** Of request 17's two edits to the same
  file, one was lost; request 19 was Haiku redoing it.

**The summarizations did not cause it.** They came before requests 30 and 50;
the file broke at request 19. They may have helped hide it: both summaries
list `loan-label.ts` as done, which is what the tool had reported, and the
agent never opened it again.

**Why it could report success:**

- Nothing enforces a check. The system prompt asks for one ("Verify after you
  edit. Run the project's relevant test, typecheck or build…",
  `packages/ai/src/instructions.ts:62`), but a turn ends whenever the model
  stops calling tools. Neither the server, the CLI nor the runner looks at
  whether a check ran or passed.
- Haiku did follow the prompt: it ran `bun test` at requests 68 and 73, and it
  passed. The fixture's visible tests import 2 of the 24 label modules, not
  `loan-label.ts`, and the fixture has no typecheck script. Only the hidden
  test loads every module.

**Who is affected:**

- The CLI is not, today: the AI SDK awaits each `onToolCall` before it reads
  the next one, so tools run one at a time. That is from reading the code, not
  from a test. It is an accident of the SDK, and nothing in `edit_file` guards
  against parallel calls.
- Past evals are. 9 of the 101 task runs saved on this machine have parallel
  edits to one file, and 4 of those 9 failed. `move-module` on Haiku had 25
  such steps in the recorded run. Sonnet's checkpoint had none, so it stands.

**Not fixed today, on purpose.** To decide:

1. Run tool calls one at a time in the eval runner, as the CLI does, then
   rerun `move-module` on Haiku for a real baseline.
2. Make `edit_file` and `write_file` safe by themselves: one write at a time
   per file, and an atomic rename. Fits D8's edit engine, and is needed before
   anything runs tools in parallel.
3. Whether a turn that changed files should have to run a check before it
   ends.
4. Whether `move-module` should have a typecheck script. Without one the
   agent's own check cannot see a broken module.

## Findings

- On a fresh screen the composer isn't focused until it is clicked, under the
  headless renderer. Same on `master`; noted in `day-01.md`.
- Tokens of a step the user aborts are unknown, so they aren't counted.
- Compaction calls count toward the session's cost but aren't charged as
  Credits. Day 5 (per-token billing) should cover them.
- OpenAI shuts `gpt-5.1` down on 2027-04-01.

## Next

- Reset the Neon development database, deploy the migrations, and test the
  chat flow, the meter and `/compact` against it. Then open the PR.
- Day 5 (honest billing).
