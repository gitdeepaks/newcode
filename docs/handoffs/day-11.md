# Day 11 handoff: subagents

Written 2026-12-24, on `feat/day-11-subagents-cli`. Every claim was true then:
check the branches, the PRs and the database before acting on it. How it works
and why is in `docs/adr/0002-subagents-as-child-sessions.md`; it isn't repeated
here.

## State

- Built, reviewed and tested, **not pushed**. Two stacked branches:
  1. `feat/day-11-subagents` (from `master`): the database, the `task` tool,
     the server. No model gets `task` with only this one.
  2. `feat/day-11-subagents-cli` (from 1): the scheduler, the runner, the CLI.
- One migration, `20261224000000_child_sessions`. It hasn't been applied to
  Neon. **The root `.env` points to production's database** (`day-05.md`).
- **One real run, and it missed the acceptance.** Sonnet 5.5, asked to "Find
  every place we parse auth tokens", never called `task`. It answered correctly
  by itself in 3 requests ($0.126, 13 credits, charged once), but its first wide
  `grep` put about 28,700 tokens in the conversation. The prompt says both
  "a search across many files" and "Do a quick lookup yourself", and it took the
  second. No subagent has run on a real model yet.

## Release order

1. A restore point in Neon, then `prisma migrate status`: only that migration
   may be missing.
2. The migration, **before** PR 1 is merged: merging deploys the server, and
   nothing runs its migrations.
3. Merge PR 1, check that Railway runs it, and try the installed `v0.6.0`.
4. Merge PR 2 and release the CLI. The server has to be there first.

## Where things are

- `packages/ai/src/subagents/`: `registry.ts` (the two agents and every limit),
  `call-schedule.ts` (what runs when), `run-subagent.ts` (one subagent's loop),
  `task-runner.ts` (session, permissions, `/undo`, files changed).
- `apps/server/src/lib/child-session.ts`, `billing.ts` (`admitChildRequest`,
  `recordChildUsage`), `routes/chat.ts` and `routes/sessions.ts`.
- `apps/cli/src/hooks/use-subagents.ts`, `use-open-subagent.ts`,
  `lib/subagent-runs.ts`, `components/chat/subagent-card.tsx`.

## Small decisions made while building

- Lock order is the Turn's row, then the Session's. Keep it, or two requests
  can wait for each other.
- Reports are asked to stay under 5,000 characters; the hard limit is 8,000.
- `cutOffBy` can be `"budget"`. An unfinished `task` call is dropped when a
  session loads, because `v0.6.0` couldn't open one.
- A child can't be deleted by itself.
- `git_status` and `git_diff` no longer write the index, so that explores
  can't meet on its lock.
- Results of a stopped Turn stay in the CLI's memory (`subagent-runs.ts`) until
  the next message. That is what lets the user look at one subagent and come
  back without losing the others.
- A subagent can be opened only once the Turn is over: leaving the parent's
  screen would end the Turn. While it works, its card says what it does.

## Tested

- `bun run verify` on both branches. Subagents on the real screen: explores side
  by side, Esc with late results, a message right after Esc, opening one to read,
  a session without results, Checks after `general`, who asks.
- The real CLI against the real server, on a throwaway Postgres 17 with a
  scripted model: results, billing (one charge per Turn) and Esc.
- **Not tested**: a subagent on a real model (the quality of its brief and report, Claude's token count, OpenAI in a subagent of several steps); the
  migration on a copy of production's data; real Polar and Clerk; Linux; a click
  on a card (the list, `/subagents`, is tested).

## Open

1. **Two `chargeTurn` calls for one Turn can lose usage** (older than Day 11;
   the next small PR). Both read the Turn, and both use the event id
   `<turn>:<chargedCredits>`. Polar ignores the second, but its usage is marked
   as reported, and `chargedCredits` can end up higher than what Polar counted. The fix must not hold a database transaction open during
   the call to Polar.
2. **A diagnostics test fails under heavy load**: "on a Bun without a type
   checker > an edit gets its errors from the language server"
   (`diagnostics.test.ts`). It failed twice, then passed 5 of 5 alone. It waits
   at most 1.5 s for the language server's first start. Not changed here.
3. **The in-memory test database mixes up parallel requests.** The real CLI's
   three subagents at once gave "bind message supplies 5 parameters, but
   prepared statement requires 4" on PGlite, and none on real Postgres in 8
   runs. Test parallel requests on a Postgres in Docker.
4. **Sonnet doesn't choose `task` for the acceptance's own question** (see
   State). The wording in `instructions.ts` and in the tool's description
   decides that.
5. **A server that is called directly** can go past a child's request limit with
   parallel requests (in the ADR, accepted).
6. **Results are lost** if the CLI is closed after Esc and before the next
   message (in the ADR, accepted).
7. Open from Day 10: its list, with the flaky test helper (9) first.

## Suggested skills

`diagnosing-bugs` for open items 1 and 2, `prisma-client-api` for 1, `retro`
before Day 12.
