# Day 4 handoff: context economy

Written 2026-12-12 on `sprint/d4-context-economy`. Claims below were true at
commit `3bdd397` (plus docs commits); re-check them before relying on them.

## State

- All "Must ship" items are built; merged to `master` in PR #17 (`840cb30`).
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
- **Migrations**: the Neon development database was reset (it held only test
  data) and both migrations ran from scratch. Baselining an existing
  `db:push` database with `migrate resolve` (README) is untested.
- **The whole flow, nothing stubbed**: the real CLI screens under OpenTUI's
  headless renderer, a server process, real sign-in, Polar's sandbox, Neon
  and live Haiku calls.
  - A prompt from the home screen, with a tool round trip. The meter showed
    the token count the provider reported.
  - `/compact`, and automatic compaction over the budget. The next turn still
    knew facts given before the summary. Both used histories written to the
    database by the test, not grown by chatting.
  - `Session.totalCostUsd` equalled the sum of its messages' costs, and the
    meter read the same after reopening the session.
- Evals (`docs/results.md`): Sonnet 8/8, $1.12. Haiku 7/8, $0.60; the failure
  is explained below and is **not a valid baseline**.

## Not checked

- The meter in a real terminal, by eye: the checks read the rendered screen
  as text.
- That Polar's dashboard shows the test's usage events. The app logged no
  ingestion error.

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

**Not fixed today, on purpose.** Decided 2026-12-12, for Day 5:

1. **The eval runner must execute tools exactly as the CLI does**, one at a
   time. Otherwise the eval measures a different system. Then rerun
   `move-module` on Haiku for a real baseline.
2. **Make `edit_file` writes atomic** (write to a temp file, then rename) **and
   serialize writes per path**, so concurrent edits can't tear a file or lose
   an update.
3. **Add a test proving the CLI runs tool calls one at a time**, instead of
   relying on reading the code.
4. **Add a typecheck script to the `move-module` fixture**, so the agent's own
   verification can catch a syntax error.

## Day 5, first item: billing

Billing charges a flat 1 credit per model call; `minimumCredits` was never
read. Day 5 starts with charging measured cost, rounded up to whole credits
(option 1).

Decided 2026-12-12, when PR #20 changed the models. One reply is one call per
tool round trip, so it costs the user 1 credit for each. The worst case below
is one call with a full context budget at the cache-write price and 128,000
output tokens, at the registry's $0.02 a credit:

| Model | Worst-case cost | Charged | Credits to cover it (`minimumCredits`) | Available |
| --- | --- | --- | --- | --- |
| GPT-6.2 Sol | $1.58 | 1 credit ($0.02) | 79 | yes |
| GPT-6.3 Astra | $6.32 | 1 credit ($0.02) | 316 | **no, until Day 5** |
| GPT-6.1 Terra | $0.79 | 1 credit ($0.02) | 40 | yes |
| GPT-6 Luna | $0.08 | 1 credit ($0.02) | 4 | yes |
| Claude Sonnet 5.5 | $1.58 | 1 credit ($0.02) | 79 | yes |
| Claude Opus 5.5 | $3.16 | 1 credit ($0.02) | 158 | **no, until Day 5** |
| Claude Haiku 5.5 | $0.07 | 1 credit ($0.02) | 4 | yes |

Ordinary calls are far cheaper: GPT-6.2 Sol averaged $0.005 over its eval run,
and the dearest was $0.02. Compactions and next-prompt suggestions aren't
charged at all.

- **To bring a model back**, set `available: true` in
  `packages/ai/src/models.ts`.
- **The sprint plan needs one change.** Day 5 item 1 floors every charge at
  `minimumCredits`. These minimums now cover the worst case, so that floor
  would charge 79 credits for an ordinary GPT-6.2 Sol call. Floor at 1 credit,
  and use `minimumCredits` only for the check before a call (item 3).
- The usage meter already measures each call's cost (`requestUsage().costUsd`
  in `apps/server/src/lib/usage-meter.ts`).

## Day 5 backlog

Added 2026-12-12, on top of the four decisions above:

1. **Railway pre-deploy command `bun run db:deploy`**, so migrations always
   run before new server code goes live. Railway's server uses the same Neon
   database as the local `.env`, so Day 4's migrations are already applied.
2. **Remove `db:push`** from the README, `AGENTS.md` and the root scripts.
   Migrations are now the only way to change the schema.
3. **Context meter after a compaction**: mark the estimate as approximate
   (e.g. `~15.7k`) until the next reply reports real usage.
4. **Product-level verification.** The agent can end a turn after edits
   without a passing check. Decide how to enforce verification (e.g. a
   completion check before a turn ends) in the product, not just in evals.
5. **Separate the production database from local development** (e.g. a Neon
   branch for dev), before real users arrive. Today both use the same one.

## Findings

- On a fresh screen the composer wasn't focused until it was clicked. Not just
  the headless renderer, as first thought: real terminals too, and the
  dialogs' search boxes. Fixed after Day 4, in `tui-layer-manager.tsx`.
- Right after a compaction the meter shows an estimate (characters / 4,
  without the system prompt and tools) until the next reply brings the
  provider's count. On ordinary text it was about 12% low on Haiku; on the
  test's repetitive `file 3 file 3…` data it was less than half the real
  number (15.7k shown, 35.2k reported one turn later).
- One suggestion request failed with "Request blocked." from the provider.
  It didn't recur in 12 tries. The CLI just shows no suggestion.
- Tokens of a step the user aborts are unknown, so they aren't counted.
- Compaction calls count toward the session's cost but aren't charged as
  Credits. Day 5 (per-token billing) should cover them.
- OpenAI shuts `gpt-5.1` down on 2027-04-01.

## Next

- Work is paused as of 2026-12-12.
- Then Day 5 (honest billing), starting with the billing item above, then the
  four decisions and the backlog.
