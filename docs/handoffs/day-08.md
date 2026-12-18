# Day 8 handoff: edit engine and diff view

Written 2026-12-17 20:35 IST on `feat/edit-engine`. Every claim was true then
and may have moved on: check the branch, PR and deploys before acting on them.
What was built is in the Day 8 status in `docs/next_level.md`; why the edit
tools refuse and match as they do is in
`docs/adr/0018-edit-only-what-the-agent-has-read.md`. How to add a tool is now
the `newcode-tool` skill.

## State

- **`write_file` needs a read to replace a file** (added late on Day 8, after
  the eval runs showed models getting round the edit rule with it).
- **Not committed yet.** Commits are signed with an SSH key that wasn't loaded
  in the agent's shell, so the first commit failed after its pre-commit hook had
  passed. Load the key (`ssh-add ~/.ssh/id_ed25519`), then commit as planned:
  `feat(ai): tolerant edit engine` (`packages/ai/src/edits`, `package.json`,
  `bun.lock`), `feat(ai): multi_edit and apply_patch tools` (the rest of
  `packages/ai`, `evals`, the server test, the CLI's tool wiring, ADR-0018,
  `GLOSSARY.md`, `AGENTS.md`), `feat(cli): inline diff rendering` (the CLI's
  diff view and its tests), and a `docs(root)` commit for `next_level.md`, this
  file and the skill. Then push the branch and open a PR.
- The branch starts at `docs/day-7-complete` (`fcaba44`), which wasn't on
  `master` when this was written.

## Tested

- `bun run verify` passes: 1,486 tests, both builds. A test added later (a
  patch names each file above its diff) passes on its own; run the full verify
  again before committing.
- Four tests run the real app off-screen against tool calls
  (`chat-screen.test.ts`).
- **Tried by hand in a real terminal** (tmux, the built CLI, the local server)
  with Haiku 5.5 and GPT-6 Luna: a `multi_edit` on a tab-indented file with
  trailing spaces (both kept); a 30-line diff collapsed, then opened with
  `ctrl+o`; an edit refused after the file changed on disk, then re-read and
  made with the user's line kept; one `apply_patch` over two files; `/undo` of
  that patch. This found that a patch's diffs ran together with no file name
  between them, now fixed.
- Evals: Haiku 5.5 and GPT-6 Luna 5 of 5 edit tasks (not recorded); the Sonnet
  5.5 checkpoint run 12 of 13, $0.34, in `docs/results.md`. The one failure,
  `commit-and-push`, is backlog 1, not this change.

## Before merging

- Deploy the server before releasing a CLI: it declares `multi_edit` and
  `apply_patch`. Check production runs the merge commit (Day 6, backlog 5).

## Backlog

1. **The evals sign commits with the user's key.** `git_commit` in an eval runs
   with the user's global git config, so with `commit.gpgsign` set and the key
   not loaded, `commit-and-push` fails. Give the eval's repository its own
   config (no signing), as the task's `solutionCommands` already do.
2. **A partial read counts as a whole one.** `read_file` with `limit` records
   the full content, so the agent may edit lines it never saw. Its `oldString`
   still has to match, so it can't overwrite them blind. Decide whether that is
   enough.
3. **Real failed edits.** Day 8 closed on 2026-12-18 with 30 hand-written
   cases and 3 real ones, by the user's decision: today's models miss about
   once in 200 edits, and repeated eval runs mostly repeat the same miss. Every
   eval run records new ones (`editCases`); run
   `bun run evals/src/collect-edit-cases.ts` after evals and review what it
   adds. New, varied edit tasks would find more than repeating the old ones.
4. **The chat doesn't scroll from the keyboard.** `PageUp` did nothing in the
   terminal; only the mouse wheel scrolls. Older than Day 8.
5. **The read record lives in memory.** After a restart of the CLI, the first
   edit of each file needs a new read. Right by ADR-0018, but it costs a
   request per file in a resumed session.

## Suggested skills

`newcode-tool` for any change to a tool; `opentui` for the diff view;
`ai-sdk` for `toModelOutput` and stored messages; `tdd` for the edit engine
(its seam is `applyEdits`).

## Next

§5.1 of `docs/next_level.md`, then Day 9 (streaming bash and diagnostics),
which appends diagnostics to the outputs of the edit tools built here.
