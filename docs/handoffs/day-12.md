# Day 12 handoff: agents and slash commands from Markdown files

Written 2026-12-28 and updated 2026-12-29, on `feat/subagents-from-files`. Every
claim was true then: check the branches, the PRs, Railway and the database before acting on it. What
was decided is in `docs/adr/0020-agents-and-commands-from-markdown-files.md`; the
interfaces, the attacks and what differs from the plan ("Built in PR …") are in
`docs/day-12-design.md`. Neither is repeated here.

## State

PR 1 (#85) and the first secrets PR (#87) are merged and released in `v0.7.4`
(2026-12-29), with a fix for git and the project's settings (#88). **The two
fixes and PRs 2 to 4 are merged, live on the server and released in `v0.8.0`**
(2026-12-29, notes in #95). PR 5 is an open draft.

| | Branch | PR | Tests |
| --- | --- | --- | --- |
| Fix | `fix/linked-commands-folder` | #89 | 2169 |
| Fix | `fix/ask-before-bash-reads-secrets` | #90 | 2285 |
| PR 2 | `feat/project-command-files` | #91 | 2371 |
| PR 3 | `feat/command-output` | #92 | 2399 |
| PR 4 | `feat/main-agents-from-files` | #93 | 2589 |
| PR 5 | `feat/subagents-from-files` | #94, a draft until its migration may run | 2647 |

Both fixes are merged into PR 2's branch, which starts from the first one.

Day 12's acceptance test passes on the real screen against a scripted server:
"one that is dropped in is in Tab and works as @okapi, with no restart, after a
yes" in `apps/cli/src/screens/chat-screen.test.ts`. No real model was called
for those; the manual check below was with one.

## What has to happen, in this order

1. ✅ Railway's PR environments, which would use production's database and keys
   (issue #86), are off since 2026-12-29. Opening a PR makes none.
2. ✅ The two fixes and PRs 2 to 4 are merged, in order.
3. ✅ PR 4's server is live on Railway, the manual check passed, and `v0.8.0` is
   published.
4. ✅ The published `v0.8.0` opens a Session with an unknown Subagent. Tried on
   2026-12-29 with a copy of its files that differed only in the server's address,
   against PR 5's server on an in-memory database: it shows `unknown subagent
   "reviewer"` as done, and that Session with its report, to read only. `v0.7.4`
   shows an empty chat for the same Session, which stays at "opening…". A release
   has production's address built in, so `SERVER_URL` doesn't change it.
5. **Next**, for PR 5, with the user's yes: a restore point in Neon,
   `bunx prisma migrate status` in `packages/db` (only
   `20261228120000_session_agent_definition` may be missing), `bun run
   db:deploy`, `migrate status` again, then the merge. After the deploy, **create and open a Session**: listing them works
   even without the column, while everything else fails. The CLI's release comes
   last, once that server is live: PR 4's server drops the list of Subagents
   without a word.

**Before each of the two releases, the manual check below.**

**The root `.env` points to production.** The migration hasn't run there.

**The migration** adds one column to `Session`, `agentDefinition`, which may be
empty, and changes no row. In the rehearsal it took 5 ms, and `v0.8.0`'s server
read, wrote and created Sessions with the column there. PR 5's server without it
fails with `P2022`, so the migration comes first. It waits for transactions that
are open on `Session`, and others wait behind it. To undo it, bring back the old
server first, then drop the column and delete the migration's row in
`_prisma_migrations`. Only the saved definitions of Subagents from files are
lost: their Sessions can then only be read.

## Manual check before each release

The user runs it, or approves its cost first. It is the only check with a real
terminal and a real model.

1. Build the CLI of that release and start it in a real terminal, in a small
   project with some login code. Select a cheap model with `/model`, such as GPT-6
   Luna or Claude Haiku 5.5.
2. Put `reviewer.md` in the project's `.newcode/agents`, while newcode runs:

   ```markdown
   ---
   description: Reviews code for bugs. Changes nothing.
   tools: [read_file, grep, glob]
   ---
   You review code. Look for bugs first. Name the file and line of each.
   ```

3. **For PR 4's release**, which can't start it as a subagent: press Tab until the
   status line says `reviewer (new)` and send "Check the login". The question
   shows the whole file. After "Always", `reviewer` answers and nothing changed.
4. **For PR 5's release**, also: Tab back to Build and send "Ask @reviewer to check
   the login". A card says `reviewer: …`, its report comes back, and the agent
   goes on with it. `/subagents` opens its session.
5. **A new session after it:** `/new`, and the same message once more. The file is
   trusted, so nothing is asked, and it works as before. Then open the first
   session again from `/sessions`: it is whole, with the subagent's card.
6. In `/permissions`, take the yes back. The next message to it asks again.

**Done for PR 4's release on 2026-12-29**, with a build of `master` at `ac8a5b3`
in tmux on macOS: steps 1, 2, 3 and 6, and 5 without the subagent. GPT-6 Luna, 2
credits for two replies. `reviewer` found both bugs that were put in the project,
with file and line, and changed nothing. It was all as written here. Worth
knowing: `/new` typed before the line under the reply shows its duration is lost,
and a session opened from `/sessions` starts in Build, as in `v0.7.4`.

Write down the model, the credits and what differed. If the model doesn't start
`@reviewer`, try it three times and note how often it did: the prompt only asks
for it (ADR-0020).

## Where things are

- `packages/ai/src/definitions/`: loading, trust (`trust.ts`), splitting and
  filling in commands, what an agent definition is.
- `packages/ai/src/permissions/limits.ts`: an agent's limits.
- `packages/ai/src/subagents/subagent.ts`: what a Subagent may do, whoever wrote
  it. `tools/task-tool.ts`: the names that the model can start.
- `apps/cli/src/hooks/use-agents.ts`: `take` is the only way from a selection or
  an `@name` to something that may be sent. `lib/turn-agent.ts`: what a Turn
  keeps.
- `apps/server/src/lib/child-session.ts`: what is saved of a Subagent.

## Found by the reviews, worth knowing

- An agent limited to `docs/**` could write outside the project through a link in
  `docs/`. Limits now go by the file that is really written (`writeTargets` in
  `checkpoints/tool-files.ts`).
- Secrets can be read from git's history with more commands than `git show`.
  `permissions/git-secrets.ts` asks wherever git tracks such a file or ever did.
- An agent without edit tools could start a Subagent that has `apply_patch`.
  Only some models have that tool, so it was left out of the comparison
  (`whyNotStartable` in `subagents/subagent.ts`).

## Not tested

- A real model with any of this: whether it starts `@reviewer` when it is asked
  to, and whether a description is enough for it to choose one. `bun run eval`
  costs money, so ask first.
- Subagents from files in a real terminal, outside of tmux and on Linux.
- The migration on a copy of production's data. It was rehearsed on a throwaway
  Postgres 17 with 200,000 made-up Sessions, see below.

## Decided on 2026-12-29

- A Subagent's model is compared with that of the agent that starts it. The line
  in ADR-0020 stays.
- The user's own `agents` folder is refused when it is a link, unlike `commands`.

## Open

1. After Esc, a stopped reply doesn't say which agent wrote it. The model then
   gets no note about a switch, instead of a wrong one.
2. The numbers (12,000 characters, 50 files, 20 Subagents, one look a second)
   are still estimates.

## Suggested skills

`code-review` and `security-review` for what changes after this, `tdd` for the
fixes, `newcode-tool` for Day 13's `run_tests`.
