# Day 6 handoff: permissions

Written 2026-12-14 on `sprint/d6-permissions`. Re-check claims before relying
on them. Why each part works as it does is in
`docs/adr/0016-ask-before-what-cannot-be-undone.md`.

## State

Built, not merged:

1. **The gate**: `packages/ai/src/permissions`. The CLI and the evals run every
   tool through `createGuardedRunTool` (`packages/ai/src/client.ts`).
2. **The question**: once, this session, this project, or no with what to do
   instead. Nothing is preselected, and Esc means no. A question that doesn't
   fit on the screen has pages, and all must be shown before it can be allowed.
3. **`/permissions`** lists what was allowed and takes it back, the answer for
   Checks too. **`--yolo`** never asks and says so under the prompt.
4. **`bash` and Checks see an allow-list of variables**, plus the user's
   `passEnv`.
5. **The CLI's `dev` script** passes on only the CLI's own settings from the
   root `.env` (`apps/cli/scripts/dev.ts`).
6. **The prompt** says that a refusal is the user's own answer. Without it,
   Haiku took the user's words for an injected instruction.

## Differs from the plan

- The user chose to ask only about destructive commands, not every edit and
  unknown command.
- No `newcode.json` is read or written: a cloned repository could bring its
  own permissions. The answer goes into the user's config.
- A force push asks. The plan refused it, but §5.1 is newer.

## Found on the way: code from a repository ran when newcode started

Bun reads `bunfig.toml` and `.env` from the folder it starts in. A cloned
repository could use the first to run code as soon as `newcode` was started
there, and the second to point newcode at a config of its own. The launcher
now switches both off. That fix has its own branch,
`fix/startup-from-hostile-repo`.

**The public release `v0.1.0` has the hole**, so users are only safe after a
new release.

## Tested

- Four security reviews, the last two after this day's merge; every finding is
  a test (`bypasses.test.ts`). **The fixes after the fourth haven't been
  reviewed by anyone else.** Each review found serious holes, so expect more.
- A fuzzer against real bash. Its first numbers were too high, because it
  repeated its scripts; see ADR-0016.
- The eval on Haiku 5.5: 36 of 36 on the final code, with 3 questions.
- **Not tried by hand in a terminal.** The tests run the real app off-screen,
  against a stand-in for the server.

## Before merging

- Deploy the server before releasing a CLI: the prompt is on the server.
- Projects whose tests need a secret from the shell's environment fail until
  its name is added to `passEnv`. The error says so.

## Backlog

1. **Edits without `/undo`.** Edits aren't asked about because `/undo` puts
   them back. Without git installed there is no `/undo`, and they still run
   unasked. Ask about the first edit in that case, or say so at the start.
2. **The agent's own temporary files.** 10 of the 17 questions in the three
   evals were about `rm` in `/tmp`, or of a test file that the agent had just made.
   Not asking about files that the same session created would need a record of
   them.
3. **A question has no time limit.** A CLI left alone waits for the answer.
   That is right for a person, but headless mode (Day 15) needs another way to
   answer.

4. **An OS-level sandbox.** The gate reads commands; it can't hold a program to
   what it said. So what isn't on its list runs, and so does anything inside
   `bun test` or a project script. Run `bash` and Checks under `sandbox-exec`
   on macOS and bubblewrap (`bwrap`) on Linux: writes only to the Workspace and
   the temporary folders, no reads of `~/.ssh` and newcode's own folders, and
   the network off or limited. To find out first:
   - `sandbox-exec` is marked deprecated by Apple, though others still use it.
   - `bwrap` isn't installed everywhere, and some systems forbid the user
     namespaces it needs. Say so when there is no sandbox, don't fail silently.
   - Package managers and dev servers need the network and caches in the home
     folder. With a sandbox, "this command needs more" becomes the question.

5. **The server doesn't deploy when only `packages/` changes.** Railway watches
   `/apps/server/**`, so the three merges of 2026-12-14 were skipped ("No
   deployment needed - watched paths not modified") and production still runs
   `023d6bd`. Watch `/packages/**`, `/package.json` and `/bun.lock` too. After
   a merge, check that production runs its commit before releasing a CLI.

## Next

§5.1 of `docs/next_level.md`, item 5: a separate database for Railway's PR
previews first.
