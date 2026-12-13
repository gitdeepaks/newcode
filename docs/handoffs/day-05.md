# Day 5 handoff: honest billing

Written 2026-12-13 on `sprint/d5-honest-billing`. Re-check claims before
relying on them.

## State

All "Must ship" items are built and merged to `master` in PR #22 (`7953162`),
and live in production. **One thing still blocks launch; see below.** Why each works as it does is in
`docs/adr/0005-charge-measured-cost-once-per-turn.md`.

1. **Price**: `creditsForUsage` (`packages/ai/src/credits.ts`), measured cost
   rounded up to whole credits.
2. **One charge per turn**: `apps/server/src/lib/billing.ts`, over two new
   tables, `Turn` and `UsageRecord`.
3. **Check before a turn**: credits for what will be sent and a short reply,
   which then limit the reply (see blocker 2). Uncharged usage counts as spent.
4. **Suggestions and compactions** are metered and paid for by the next turn.
5. **Budgets**: `/budget 50`, `/budget off`, `/budget`. A refused message
   opens a dialog that raises the budget and sends it.
6. **`/usage`**: credits by model and by session over 7 days. It starts empty:
   usage from before Day 5 wasn't recorded.
7. **A turn that fails before the model answers** costs 0.

GPT-6.3 Astra and Claude Opus 5.5 can be picked again. They were held back
only while billing was flat.

## Differs from the plan

- The client sends no `turnId`; the user message's id names the turn.
- Charges are floored at 1 credit, not at `minimumCredits`, which is gone.

The migration `20261213000000_turn_billing` was applied to the Neon database,
which production and local development share, before the merge.

## Launch blockers

### 1. Charges carried no margin: fixed

Every charge is now provider cost / (1 - 0.5). A Sonnet turn of 3 model calls
costs 2 credits instead of 1; one with 100k input and 10k output costs 30
instead of 15. The margin is one constant, `TARGET_GROSS_MARGIN` in
`packages/ai/src/models.ts`. **Revisit it with real usage**: `UsageRecord`
keeps the provider's cost beside each turn's credits.

Users now see credits everywhere, not provider dollars: in the context meter
and in `/usage`.

### 2. The check before a turn was too high: fixed

The balance now sets how long a reply can get (ADR-0005). Credits needed to
start a turn, at the 50% margin:

| Model | Before | New session | Full context |
| --- | --- | --- | --- |
| GPT-6.2 Sol, Claude Sonnet 5.5 | 158 | 10 | 38 |
| Claude Opus 5.5 | 316 | 19 | 76 |
| GPT-6.3 Astra | 632 | 37 | 152 |
| GPT-6.1 Terra | 79 | 5 | 19 |
| GPT-6 Luna, Claude Haiku 5.5 | 8 | 1 | 2 |

"Before" is what the old check would have needed with the margin added. "New
session" is about 5,000 tokens sent; a repository with long instruction files
needs a few credits more.

- Before a turn, both screens warn "Low balance: replies may be shorter. Top
  up to continue." whenever the balance can't pay for the model's longest
  reply. That is below about 130 credits on Sonnet and 520 on Astra, so Astra
  users see it for half of a pack, though few replies are anywhere near that
  long. Raise the bar in `apps/cli/src/lib/balance-notice.ts` if it nags.
- A reply that is cut off says so, and names the file that was not changed.
- Fixed on the way: after any cut-off file write, OpenAI models tried the same
  write again, up to 10 times, and each try was billed.

### 3. Production can't take real money: open

Checked 2026-12-13 against production's own settings. The code and the setup
agree: one product, "1,000 Credits" for $20, paid once, not archived, granting
1,000 units on the meter the server reads; that meter sums `credits` over
`newcode_usage` events. But **`POLAR_SERVER` is `sandbox` there**, with the
same Polar token, product, meter, Neon database and Clerk keys as local
development. Checkouts use test cards, and development writes to production's
data. To launch:

1. In a live Polar organization, create the same meter and product.
2. Create an access token there, and set the four `POLAR_*` variables on
   Railway.
3. Give production its own database and a production Clerk instance: today's
   keys are for a Clerk development instance.
4. Buy one pack for real, run one turn, and refund it.

Balances don't move over from the sandbox.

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

- A real turn against production. To do once blockers 1 and 2 are deployed.
- How close the estimate for a stopped call is to the provider's bill.

## Open

- A turn abandoned by someone who never comes back is never charged.
- Polar's balance lags a little behind its events, so a user near zero can
  start one turn more than they should.

## Next

- Run one real turn against production once this is deployed.
- Before launch: blocker 3, a live Polar setup.
- The four decisions and the backlog in `day-04.md` are still open. None was
  part of this branch.
- Then Day 6 (permissions and safe execution).
