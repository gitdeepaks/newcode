# Day 10 handoff: tasks, questions and sessions

Written 2026-12-22 on `feat/day-10-tasks-sessions`, the day before the release.
Every claim was true then: check the PR, the database and the deploys before
acting on it. More on what was built is in the Day 10 status in
`docs/next_level.md`.

## State

**Update, 2026-12-23: released as `v0.6.0`**, by the steps below. Both
migrations are applied to production, PR #62 is merged (`775b74d`), Railway runs
that commit, and the installed CLI was tried against it. The Neon branch
`before-v0.6.0` was the restore point. **Corrected 2026-12-25: it no longer
exists.** Neon deletes a new branch after 1 day by default. The rest of this
section is from the day before.

- PR #62 is approved, not merged. Nothing is deployed, and neither migration
  has been applied to the Neon database by this work.
- **The root `.env` points to production's database** (`day-05.md`). Running
  this branch's server, or `bun run db:deploy`, uses production.

## Built

- **`todo_write`**: the agent's task list, shown above the composer.
- **`question`**: a multiple-choice question in a dialog, or an answer of
  one's own. Esc is no answer, and the agent goes on.
- **Sessions**: named by the cheap model after the first turn (metered),
  `/rename`, `/fork`, `/export` and `/export json`, and in `/sessions` ctrl+r
  renames and ctrl+d twice deletes.
- **`chat-screen.tsx`** went from 993 lines to under 250 (C12). The debug toast
  commands are gone (C11).

## Bugs found, all fixed with a test

In review:

- **Deleting a session gave credits back.** Its turns and usage went with it,
  also what Polar hadn't been told of. Deleting is now soft
  (`Session.deletedAt`): the messages and title go, the usage stays and is
  charged.
- **A deleted session kept its title**, which is written from the conversation.

In a real terminal (tmux, a throwaway Postgres 17 in Docker):

- **Ctrl+D in `/sessions` could delete the wrong session.** The search field
  acted on the key too and moved the highlight to the first row. The warning
  now names the session.
- **Holding ctrl+d deleted one session after another.** The second press now
  counts only once the key has been quiet for 250 ms (`lib/delete-key.ts`).
- **`/export` ignored the session's title** in the Markdown heading.

In CI: `leftovers.test.ts` could read a record just before it was renamed. A
race in the test only.

## Tested

- `bun run verify`: 1,626 tests, both builds.
- By hand: all of the above, the question dialog (a number, own text, esc), and
  quitting with `/exit` and ctrl+c. `/exit` also ended a background command.
- Sonnet 5.5 renamed a function across 5 files correctly without a task list
  ($0.024). Models may skip it on quick jobs; the prompt stays as it is.
- Not tested: the two migrations on a copy of production's data. They ran on
  empty databases only.

## Tomorrow's release, in order

The tag is `v0.6.0`. Stop at the first step that fails.

1. **Write `docs/releases/v0.6.0.md`** and move the versions in the README's
   install section, on this branch, so that there is one merge. The release
   workflow fails without the notes. Update PR #62's description too: it still
   says that nothing was tried by hand. Wait for CI.
2. **Make a restore point** of the production database in Neon (a branch), with
   auto-delete set to Never.
3. **Look before migrating**, from this branch:
   `cd packages/db && bunx --bun prisma migrate status`. It must list exactly
   two as not applied: `20261222000000_session_forks_and_titles` and
   `20261222120000_session_soft_delete`. If not, stop.
4. **Migrate production**: `bun run db:deploy` from the root. This comes before
   the merge, because merging deploys the server and nothing runs its
   migrations. Without the new columns, every session request fails.
5. **Check that the old server still works**: one message with the installed
   `v0.5.0`. The migrations only add (two nullable columns, a foreign key, an
   enum value), so it should.
6. **Merge PR #62**, and wait for CI on `master`.
7. **Check that Railway runs the merge commit.** It has skipped a deploy
   before (`day-06.md`, backlog 5).
8. **Try the new CLI against production**, before publishing it:
   `SERVER_URL=<deployed-api-url> bun run dev:cli`. One turn, its title in
   `/sessions`, `/rename`, `/fork`, `/export`, then delete those test sessions.
   One message with `v0.5.0` too.
9. **Publish**: Actions > Release CLI > Run workflow on `master`, tag `v0.6.0`,
   with the inputs described in the README.
10. **Install it** with the README's command, on a session of your own: one turn
    and `/sessions`.
11. **Update the Day 10 status** in `docs/next_level.md`: merged and released.

**Until users upgrade**, `v0.5.0` gets calls for tools it doesn't know. It
answers them with an error and the model goes on; sessions with such calls still
open there (checked against its code).

**If the server has to go back**, redeploy the last commit before the merge and
leave the migrations in place. Deleted sessions stay hidden, since their
messages are gone. Don't drop `deletedAt`: it tells which sessions are deleted.

## Open

1. **Side usage may never reach Polar.** A title, suggestion or compaction is
   paid for by the session's next reply. Without one it counts against the
   balance, but is never charged. Older than Day 10.
2. **A reopened session is scrolled too far**, with up to half a screen of blank
   rows under the last reply. Also on `master`.
3. **The first `up` after deleting the last session in the list does nothing.**
   Harmless: the highlight is right, and so is what ctrl+d deletes.
4. **Holding ctrl+d could still delete** where the keyboard repeats slower than
   4 times a second.
5. **A crash can leave a `<pid>.json.new`** in the `processes` folder. Nothing
   reads it or removes it.
6. **`bypasses.test.ts` failed once** in a pre-commit run (`source --
   /dev/stdin`), then passed 5 of 5. Not looked into.
7. **Production shares its database with development** (`day-05.md`, launch
   blocker 3). It is why this day's test needed a container.
8. Still open from Day 9: its backlog.
9. **A CLI test fails on a slow machine**, in a separate PR: "a turn that
   changed nothing has no line" (`chat-screen.test.ts`) failed CI on `master`
   after the merge (2026-12-23). `render-session.tsx` types 100 ms after the
   reply's text appears. Under load the composer is still disabled then, so
   `/undo` is lost. Under heavy CPU load it failed 6 of 6 times, without it it
   passed 5 of 5. The helper should wait until the composer accepts input
   before typing, and the test should pass under CPU load.

## Next

The release above is done. Next: the test helper (open item 9), then
§5.1 of `docs/next_level.md`.
