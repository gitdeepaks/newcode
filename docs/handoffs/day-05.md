# Day 5 handoff: honest billing

Written 2026-12-13 on `sprint/d5-honest-billing`. Re-check claims before
relying on them.

## State

All "Must ship" items are built. Why each works as it does is in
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

## Before merging

**Run `bun run db:deploy` first.** The migration `20261213000000_turn_billing`
only adds (two tables, one enum, one nullable column), so the code running now
keeps working with it. The new code does not work without it. Production and
local development share the Neon database.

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

- The migration on Neon.
- How close the estimate for a stopped call is to the provider's bill.

## Open

- **There is no margin.** A credit sells for $0.02 and buys $0.02 of provider
  cost, so Polar's fees and hosting come out of our pocket. Decide the price
  before real users pay (`targetGrossMargin` in `models.ts` says 70%, and
  nothing reads it).
- A user with fewer than 79 credits can't start a turn on GPT-6.2 Sol or
  Claude Sonnet 5.5, though an ordinary one costs 1 or 2. The error says what
  is needed and points at cheaper models.
- A turn abandoned by someone who never comes back is never charged.
- Polar's balance lags a little behind its events, so a user near zero can
  start one turn more than they should.

## Next

- The four decisions and the backlog in `day-04.md` are still open. None was
  part of this branch.
- Then Day 6 (permissions and safe execution).
