# Day 5 handoff: honest billing

Written 2026-12-13 on `sprint/d5-honest-billing`. Re-check claims before
relying on them.

## State

All "Must ship" items are built and merged to `master` in PR #22 (`7953162`),
with the margin and the reply limit following in PR #24 (`5aecfd6`). All of it
is live in production. **One thing still blocks launch; see below.** Why each
works as it does is in `docs/adr/0005-charge-measured-cost-once-per-turn.md`.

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

- **Production, 2026-12-13, after PR #24 (`5aecfd6`) deployed**: the built CLI
  ran a Sonnet turn that read, edited and ran a file. Three model calls cost
  $0.01403, sold for 2 credits. Polar (the sandbox) got exactly one event, with
  the same tokens, cost and credits, and the balance went from 4,502 to 4,500.

## Not checked

- How close the estimate for a stopped call is to the provider's bill.

## Open

- A turn abandoned by someone who never comes back is never charged.
- Polar's balance lags a little behind its events, so a user near zero can
  start one turn more than they should.

## Backlog

Added 2026-12-13. Not built yet, on purpose.

1. **Railway pre-deploy command: `bun run db:deploy`.** First since
   2026-12-13, moved here from `day-04.md`. Merging to `master` deploys the
   server, but nobody runs its migrations: three had to be applied by hand
   before a merge in two days (`token_usage`, `turn_billing`,
   `usage_reported_at`). Forget one, and every chat request fails until it runs.
   - Railway also deploys a preview server for each PR, with a copy of
     production's variables. Checked 2026-12-13 on the preview of PR #34: the
     same `DATABASE_URL`, model provider, Clerk and Polar keys. With the command
     in place, opening a PR would apply its migration to production before
     anyone has approved it. So, in this order (the user does the Railway
     settings):
     1. **Check that "Enable Bot PR Environments" is off** (Project Settings →
        Environments). This is the way in for code nobody on the project wrote:
        with it on, a PR from any GitHub bot gets a preview. Strangers' forks
        are not: Railway doesn't deploy PRs from users outside the project.
     2. **Give previews their own credentials**, not sealed: test keys for the
        models with a low spend limit, Clerk test keys, Polar's sandbox, and a
        Neon branch for each PR that is deleted with it. This comes before
        sealing, because without a `DATABASE_URL` the server doesn't start.
     3. **Seal production's secrets**: the model, Polar and Clerk keys and
        `DATABASE_URL`. Sealed variables aren't copied to PR environments. Save
        each value in a password manager first: a sealed one can't be read back
        or unsealed, only replaced.
     4. **Check it on a PR**: its preview starts, and its `DATABASE_URL` is the
        Neon branch's. `railway variables` no longer shows production's, so
        compare with the branch.
     5. **Only then add the pre-deploy command.**
   - Railway's docs: [sealed variables](https://docs.railway.com/variables#sealed-variables)
     and [PR environments](https://docs.railway.com/environments#pr-environments-1),
     read 2026-12-13.
   - The old server keeps running while the new one starts, so a migration must
     still work for the code before it. All three did.
2. **Concurrent turns can overdraw.** Each turn checks the full balance, then
   spends: check-then-act, the same race as the eval runner's parallel tool
   calls (`day-04.md`). Two turns started together can each be allowed all of
   it. Reserve credits when a turn starts, and release the unused part when it
   ends. Checking and reserving must be one atomic step in our database, since
   Polar only hears of a turn at its end. A turn can also be abandoned during a
   tool, so a reservation needs an expiry.
3. **The low-balance warning fires too early on expensive models.** It shows
   whenever the balance can't pay for the model's longest reply (128,000
   tokens): below about 520 credits on GPT-6.3 Astra, half a pack. Base it on a
   typical large turn instead, measured from `UsageRecord` once there is usage.
   It lives in `apps/cli/src/lib/balance-notice.ts`. The limit itself stays as
   it is, so a reply longer than typical could then be cut off unannounced; the
   message after a cut-off still covers that.
4. **Production environment.** A separate production Polar (not the sandbox),
   its own database, and Clerk production keys, before real users pay. Steps
   are under launch blocker 3.
5. **Git detection misses repos set by `GIT_DIR`.** `findGitRoot`
   (`packages/ai/src/project-context/discover.ts`) looks for `.git` in the
   workspace and its parents. A bare dotfiles repo, used through `GIT_DIR` and
   `GIT_WORK_TREE`, has none, so the model is told there is no git, though the
   git tools work there. Ask git instead: `git rev-parse --is-inside-work-tree`,
   plus `--show-toplevel` for the root, which decides where instruction files
   are read from. Test a worktree, a submodule and `GIT_DIR`/`GIT_WORK_TREE`.
   - Checked 2026-12-13: worktrees and submodules are detected today, since a
     `.git` file counts too. Their tests guard against a regression.
   - For dotfiles the root is the home folder. Listing untracked files there,
     as the file tree does now, could be slow and fill the prompt.
6. **Concurrent `/undo` on one session.** Add a per-session lock on the
   snapshot store (`packages/ai/src/checkpoints/checkpoints.ts`), so a second
   undo fails with a clear message instead of racing. Within one CLI they
   already wait for each other; the race is between two CLIs with the same
   session open.
   - Recording has the same gap: each CLI writes the session's whole journal,
     so the last one to save drops what the other recorded. Decide whether the
     lock covers that too.
   - A CLI that is killed must not leave the session locked.
7. **Snapshot cost in large repositories**: 0.5 s per tool call at 50,000
   files. For tools that know their target path (`edit_file`, `write_file`),
   snapshot only that path; keep the full snapshot for `bash`. `delete_file`
   knows its path too. `snapshotFiles` in
   `packages/ai/src/checkpoints/shadow-repo.ts` already does this for big
   folders without git.
8. **Unknown message parts.** Make the server tolerate parts from newer CLIs
   instead of refusing the conversation, so server and CLI don't need lockstep
   deploys. Today `validateHistory` in `apps/server/src/routes/chat.ts` answers
   400 for a `data-*` part it has no schema for (checked against `ai@7.1.5`).
   - The CLI has the same gap the other way round: `validateCodingAgentMessages`
     in `packages/ai/src/client.ts` throws, so an older CLI can't open a session
     that has a newer part.
   - Leaving a part out must not lose it: the server stores the whole reply
     again on each request, so it has to keep what it doesn't understand.

## Next

Reordered 2026-12-13: follow §5.1 of `docs/next_level.md`. It starts with the
four decisions in `day-04.md`, and places the backlog of both handoffs.
