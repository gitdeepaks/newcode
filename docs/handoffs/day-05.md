# Day 5 handoff: honest billing

Written 2026-12-13 on `sprint/d5-honest-billing`. Re-check claims before
relying on them.

## State

All "Must ship" items are built and merged to `master` in PR #22 (`7953162`),
and live in production. **Two things block launch; see below.** Why each works as it does is in
`docs/adr/0005-charge-measured-cost-once-per-turn.md`.

1. **Price**: `creditsForUsage` (`packages/ai/src/credits.ts`), measured cost
   rounded up to whole credits.
2. **One charge per turn**: `apps/server/src/lib/billing.ts`, over two new
   tables, `Turn` and `UsageRecord`.
3. **Check before a turn**: `minimumCredits` to start one, 1 credit to go on.
   Uncharged usage counts as spent.
4. **Suggestions and compactions** are metered and paid for by the next turn.
5. **Budgets**: `/budget 50`, `/budget off`, `/budget`. A refused message
   opens a dialog that raises the budget and sends it.
6. **`/usage`**: cost by model and by session over 7 days. It starts empty:
   usage from before Day 5 isn't in `UsageRecord`.
7. **A turn that fails before the model answers** costs 0.

GPT-6.3 Astra and Claude Opus 5.5 can be picked again. They were held back
only while billing was flat.

## Differs from the plan

- The client sends no `turnId`; the user message's id names the turn.
- Charges are floored at 1 credit, not at `minimumCredits`.

The migration `20261213000000_turn_billing` was applied to the Neon database,
which production and local development share, before the merge.

## Launch blockers

Recorded 2026-12-13. Not built yet, on purpose.

### 1. Charges carry no margin

A turn is charged its provider cost. It must be charged
`cost / (1 - targetGrossMargin)`. The registry has `targetGrossMargin` (0.7 on
every model), but nothing reads it. **The margin itself is still to be
chosen.** What it does to real turns, in credits:

| Turn | Cost | No margin (today) | 30% | 50% | 70% |
| --- | --- | --- | --- | --- | --- |
| Sonnet, 3 model calls (Day 5 test) | $0.015 | 1 | 2 | 2 | 3 |
| Opus, stopped midway (Day 5 test) | $0.023 | 2 | 2 | 3 | 4 |
| Sonnet, 100k input and 10k output | $0.30 | 15 | 22 | 30 | 50 |

To settle when building it:

- The change belongs in `creditsForUsage`, which today sees only a cost. A
  turn can mix models (its reply, a compaction, a suggestion), so either one
  margin holds for all of them or each record is priced by its own model.
- `minimumCredits` must rise by the same factor, or it no longer covers the
  dearest call. That makes blocker 2 worse.
- The context meter and `/usage` show provider cost in dollars. With a margin
  that is no longer what the user pays; show credits instead.
- Polar's fees come out of the margin.

### 2. The check before a turn is too high

The only pack on sale is **1,000 credits for $20** (read from Polar's sandbox;
production's products weren't checked). Credits needed to start a turn:

| Model | Today | At 30% | At 50% | At 70% |
| --- | --- | --- | --- | --- |
| GPT-6.2 Sol, Claude Sonnet 5.5 | 79 | 113 | 158 | 264 |
| Claude Opus 5.5 | 158 | 226 | 316 | 527 |
| GPT-6.3 Astra | 316 | 452 | 632 | **1,054** |
| GPT-6.1 Terra | 40 | 57 | 79 | 132 |
| GPT-6 Luna | 4 | 6 | 8 | 14 |
| Claude Haiku 5.5 | 4 | 6 | 8 | 13 |

- **A new pack can start a Sonnet or GPT-6.2 Sol turn**, at any of these
  margins.
- **The end of the pack is stuck.** The last 78 credits ($1.56) can't start a
  turn on either; at 70% it is the last 263, a quarter of the pack. Ordinary
  turns cost 1 to 3.
- **At 70%, a full pack can't start GPT-6.3 Astra at all.**

Checking against the model's real `maxOutputTokens` would change nothing: the
minimum already uses it. It is 128,000 on every model, and it makes up over
80% of the figure. Options:

- **A. Let the balance set the output limit (recommended).** Check for this
  request's real context plus a small reply (8,000 tokens), and send the
  provider a `max_tokens` the balance can pay for. Sonnet then starts at 5
  credits with a 5k context and 19 with a full one (16 and 64 at 70%). Nobody
  overdraws, and the same limit can guard a turn under way, which today can
  overdraw by one call. Cost: near zero, a long reply can be cut off, so the
  CLI must say why. `createCodingAgent` already takes `maxOutputTokens`.
- **B. A small capped overdraft.** Start a turn with any credit left and let
  the balance go to, say, -20; the next pack pays it back. Nothing is cut off.
  But the cap only holds if the output is limited as in A; without that, one
  call can overdraw by its whole worst case ($1.58 on Sonnet, $6.32 on Astra).
  Whoever never buys again never pays. Whether Polar's meter goes below zero
  is unchecked.
- **C. A lower fixed output limit for everyone**, e.g. 32,000: Sonnet starts
  at 31 credits. Simplest, but it brings back the truncated files and plans
  that C2 fixed, for users with plenty of credit too.

A and B combine: A's limit, plus a few credits of overdraft so a reply isn't
cut short over a cent.

## Checks run

- `bun run verify`. The route tests (`apps/server/src/routes/chat.test.ts`)
  run the real routes and queries on an in-memory Postgres with every
  migration applied; only the provider, Polar and sign-in are stood in for.
- The built CLI in tmux, with live models, Polar's sandbox and a real sign-in,
  on the in-memory database:
  - a Sonnet turn of 3 model calls: one charge, 1 credit;
  - reaching a budget, keeping it, raising it;
  - stopping Opus mid-essay: 2 credits, estimated;
  - Polar lists exactly one event per turn, with model, tokens and credits,
    and ignored a repeated event id.

## Not checked

- A real turn against production since the merge.
- How close the estimate for a stopped call is to the provider's bill.

## Open

- A turn abandoned by someone who never comes back is never charged.
- Polar's balance lags a little behind its events, so a user near zero can
  start one turn more than they should.

## Next

- Before launch: the two blockers above, starting with the choice of margin.
- The four decisions and the backlog in `day-04.md` are still open. None was
  part of this branch.
- Then Day 6 (permissions and safe execution).
