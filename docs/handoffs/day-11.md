# Day 11 handoff: subagents

Written 2026-12-24, on `feat/day-11-subagents-cli`. Every claim was true then:
check the branches, the PRs and the database before acting on it. How it works
and why is in `docs/adr/0002-subagents-as-child-sessions.md`; it isn't repeated
here.

## State

**Update, 2026-12-25: released as `v0.7.0`**, by the steps below. The migration
is applied to production, and PRs #64 (`0fa9eb2`) and #65 (`c5d8e47`) are
merged. The Neon branch `before-v0.7.0` is the restore point, with auto-delete
set to Never. The CLI built from `master` was tried against production on GPT-6
Luna: three explores ran at the same time and all finished, in one run (136
seconds, 6 credits), and Esc stopped three more. Each of the five turns was
charged once. A first try failed because the Mac went to sleep (open item 8).
The rest of this section is from the day before.

**Update, later on 2026-12-25: `v0.7.1`** is released from `5255fe3`, and the
server runs that commit. It has PRs #68 (`db04b4c`), #69 (`ee777fc`), #70
(`028083e`) and #71 (`caa2bfa`); the notes came with #72. The migration
`20261225180000_turn_pending_charge` was applied before #70 was merged, without
a restore point, because there are no real users. Checked in production on
GPT-6 Luna, with one message after #70 and one session on the installed
`v0.7.1`: each of the two turns left its `UsageRecord`s and one Polar event,
was charged 1 credit, and had `pendingCharge` back to null. Both sessions are
deleted. They cost $0.0014 together, and the eval run $0.05.

**Update, last on 2026-12-25: `v0.7.2`** is released from `6ef1d28`. It has PRs
#74 (`7a9c8b7`), #75 (`c09f6c5`) and #76 (`84557a8`); the notes came with #77.
The server runs `84557a8`: Railway skips merges that change only the CLI or the
docs. No migration. Checked before #76 was merged:

- **`apply_patch` on GPT-6 Luna**, a patch for two files it hadn't read: refused
  in 8 runs, with both files shown and nothing changed, and the next patch
  worked each time without a `read_file`. In other runs Luna read the files
  first, although it was told not to, so nothing was refused.
- **A real terminal on GPT-6.2 Sol**, the default model, against #76's preview
  server: a refused edit showed two short lines and no file text, and the stored
  message had none either.

After the release, the installed `v0.7.2` opened a session made with `v0.7.1`,
with an old refusal in it, and went on with it. The test sessions are deleted.
All of this cost about $0.05.

**The checks left open by that release**, also on 2026-12-25, with the installed
`v0.7.2` against production (GPT-6 Luna unless named; $0.03 in all):

- **A file the user changed after the agent read it: pass.** The edit was
  refused, the user's line stayed, and the next edit kept it. Told to make "one
  call, then stop", Luna stopped after the refusal and said why. With a plain
  request, 3 of 3 runs changed the file and kept the line.
- **A large file that wasn't read (200 lines): pass.** The refusal said to use
  `read_file` and had no text: the input grew by 222 tokens. The model then read
  the file and made the edit.
- **Claude Sonnet 5.5: pass**, in one run. Its refused edit was sent again at
  once, without a `read_file`.
- **Typing while a chat opens: fail.** 88 keys without a pause: after an empty
  Enter, 1 of 3 runs lost a key; after a first message, 2 of 2 lost 38 to 40.
  Fixed in PR #79, released in `v0.7.3` (below).

**Update, after those checks on 2026-12-25: `v0.7.3`** is released from
`8167716`. It has PRs #79 (`e44487c`) and #81 (`bb0f366`); the notes came with
#82. The server runs `bb0f366`; what came after it is docs. Checked with the
installed `v0.7.3` against production:

- **Typing while a chat opens: pass.** All 88 keys were kept in 3 of 3 runs
  after an empty Enter, and in 3 of 3 after a first message.
- **Enter twice at once on the home screen: pass**, in one run with nothing
  typed: one chat. Before the fix, tests started two, with and without a
  message.
- **Suggested prompts:** only one was looked at in production, and it was good.

- Built, reviewed and tested, not merged. Two stacked branches, each with a PR:
  1. `feat/day-11-subagents` (from `master`): the database, the `task` tool,
     the server. No model gets `task` with only this one.
  2. `feat/day-11-subagents-cli` (from 1): the scheduler, the runner, the CLI.
- One migration, `20261224000000_child_sessions`. It hasn't been applied to
  Neon. **The root `.env` points to production's database** (`day-05.md`).
- **Real runs** (2026-12-24, $0.44 together), on a throwaway Postgres and a fake
  Polar:

  | Question | Model | Subagents | Cost, credits |
  | --- | --- | --- | --- |
  | Every place we parse auth tokens, old wording | Sonnet 5.5 | none | $0.128, 13 |
  | The same, new wording | Sonnet 5.5 | 2 explores, overlapping | $0.055, 6 |
  | How a tool call gets to the screen | Sonnet 5.5 | 2 explores, overlapping | $0.044, 5 |
  | The server's default port | Sonnet 5.5 | none, as it should be | $0.037, 4 |
  | Rename a function in 7 files, told to use `general` | GPT-6.2 Sol | 1 general | $0.171, 18 |

  The answers were right, apart from some line numbers. The old wording, "Do a
  quick lookup yourself", had outweighed "a search across many files".
- **The last run didn't finish.** `general` did the rename correctly, and the
  parent checked it. Then the parent asked to run `bun run verify` outside the
  sandbox, and the script had nobody to answer. A scripted next message then
  charged the open turn once, 18 credits. Accepted as it is.
- **The auth question before and after**: about 30,200 tokens added to the
  parent and 13 credits without subagents, 4,088 tokens and 6 credits with two
  explores. That is one run of each, not a benchmark.
- **OpenAI's item ids**: newcode doesn't send them today, in any session. The
  subagent runner now keeps them on its tool calls, as the AI SDK does for the
  parent. No failure was seen without them, and this fixed none.

## Release order

1. A restore point in Neon, with auto-delete set to Never, then
   `prisma migrate status`: only that migration may be missing.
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
- **Not tested**: a real `general` turn to its end, a model choosing `general` by
  itself; the migration on a copy of production's data; real payments; Linux; a
  click on a card (the list, `/subagents`, is tested).

## Open

1. **Done 2026-12-25** (`fix/charge-turn-race`): two `chargeTurn` calls for one
   Turn could lose usage, and so could a retry after Polar's answer was lost.
   An event is now saved before it is sent (ADR-0005). It brings a migration,
   `20261225180000_turn_pending_charge`. On a Postgres in Docker, with parallel
   charges and random failures, the old code was right in 1 of 20 runs and the
   new code in 20 of 20.
2. **Done 2026-12-25** (`test/flaky-cli-helper`): the diagnostics test "an edit
   gets its errors from the language server" failed under heavy load, because it
   gave the server 1.5 s for its first start. It now waits up to 25 s. What
   users get is unchanged: an edit still waits 1.5 s at most.
3. **The in-memory test database mixes up parallel requests.** The real CLI's
   three subagents at once gave "bind message supplies 5 parameters, but
   prepared statement requires 4" on PGlite, and none on real Postgres in 8
   runs. Test parallel requests on a Postgres in Docker.
4. **Done 2026-12-25** (`feat/read-lines-and-grep-limit`): `grep` stops at about
   4,000 tokens, cuts long lines around the match, and says what it left out and
   how to narrow the search. One wide `grep` on this repository went from 22,700
   tokens (90,786 characters) to 3,900 (15,613), estimated at 4 characters a
   token.
5. **Done 2026-12-25** (the same branch): `read_file` gives the model line
   numbers. Before, it counted lines itself, and some numbers in its answers
   were wrong. Numbers copied into an edit are taken off, or the edit
   is refused (ADR-0018). An eval run with Haiku passed 14 of 14 tasks for $0.05,
   and no edit had a number in it (`docs/results.md`, 2026-12-25).
6. **A server that is called directly** can go past a child's request limit with
   parallel requests (in the ADR, accepted).
7. **Results are lost** if the CLI is closed after Esc and before the next
   message (in the ADR, accepted).
8. **Done 2026-12-25** (`feat/cli-version-and-awake`): on macOS, newcode keeps
   the computer awake while a turn runs (`apps/cli/src/lib/keep-awake.ts`).
   Closing the lid can still put it to sleep, and Linux has nothing like it.
   Why it was needed: that day the Mac went to sleep while three explores
   worked. All three failed with "The request to the server failed", and the
   parent did the search itself (647 seconds and 10 credits, against 136 and 6
   on the second try). The server had finished its side.
9. Open from Day 10: its list, without the flaky test helper (9), which is done.
10. **The input grew since 2026-12-15: the cause is known.** On the 12 eval tasks
    that both full Haiku runs have, input tokens went from 448,356 to 719,868.
    About 70% of the rise is the fixed part of each request (the system prompt
    and the tools), and about 30% is more requests (63 to 73). The fixed part,
    by Anthropic's token counter:

    | After | Tokens | Added |
    | --- | --- | --- |
    | 2026-12-15 (`7d541e5`) | 3,967 | |
    | The sandbox, `git_commit`, `git_push` (#42) | 4,619 | 652 |
    | The edit engine, `multi_edit` (#51) | 5,220 | 601 |
    | `diagnostics`, `bash_output`, long output (#53, #54) | 5,861 | 641 |
    | `todo_write`, `question` (#62) | 6,697 | 836 |
    | Line numbers, the `grep` limit (#71) | 6,787 | 90 |

    The extra requests start at #51, whose rule to read before an edit
    (ADR-0018) also refuses edits. In `shapes-perimeter`, the mean of 3 runs went
    from 29,531 tokens before it to 55,715 after it (59,051 on `master`).
    `move-module` depends on whether Haiku writes one script or reads and edits
    each file, on every commit, so 3 runs don't show a cause there.
    `perf/smaller-tool-schemas` (PR #74, in `v0.7.2`) takes 434 tokens of schema boilerplate out of
    every request (6,787 to 6,353; with `task`, as users have it, 7,373 to 6,915).
    **A refused edit now gives the file's text** (PR #76, `84557a8`, in
    `v0.7.2`; ADR-0018), so the model can send it again without a
    `read_file`. The code alone did almost nothing: the instructions said "only
    read_file counts as a read", and Haiku 5.5 read again in 38 of 40 samples of
    a refused edit. With that rule changed, it sent the edit again at once in 39
    of 40. `shapes-perimeter`, the mean of 10 runs each: 6.6 requests and 64,636
    input tokens before, 5.6 and 53,398 after. Don't credit the change with all
    of that: only 2 of the 10 runs before had such a refusal, and 1 of the 10
    after. The full eval passes 14/14.
    The runs cost $0.30. The rest of the fixed part is tools that do something.
11. **A message typed while a chat is still opening is lost.** It happened once,
    to a script that typed 3 s after Enter on the home screen. **Fixed
    2026-12-25** (`fix/typing-while-chat-opens`): both prompts were disabled
    until the chat was there, so they had no focus. They now take text, and show
    "opening…" until Enter works. In a real terminal, with a server that took
    1.4 s, 88 keys typed without a pause were all kept in 3 of 3 runs; before,
    30 were. **Not all of it:** `v0.7.2` still lost keys against production (see
    the top); PR #79 fixes the rest, in `v0.7.3`. The prompt still takes no text
    while a reply runs, so keys typed after the reply starts are lost. To be
    built later: `docs/next_level.md`, backlog 22.
12. **A suggested prompt can show the model's thinking.** Seen once on GPT-6
    Luna: "We need answer exactly one useful next user prompt under 160 chars
    based coding convo…". **Fixed 2026-12-25** in PR #81. Suggestions always
    come from Luna, whichever model the chat uses, with reasoning off, and then
    it sometimes thinks in its answer (4 of 240 samples of a chat like that
    one). More often it went on as the assistant: 96 of the 236 samples with an
    answer weren't something a user would send. The request now comes after the
    chat (150 of 150 samples were fine, on five short chats), and a filter drops
    odd ones. The filter doesn't catch a plain statement such as "`box.ts`
    already has `limit` set to `11`". Long sessions weren't tried.

## Suggested skills

`newcode-tool` for open items 4 and 5, `retro` before Day 12.
