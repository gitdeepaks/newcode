# Day 12.5 handoff: two backlog items, and v0.9.1

Written 2026-12-30. Every claim was true then: check the branches, the PRs and
Railway before acting on it. It adds to `day-12.md`, which still holds for agents
and commands from files.

## State

- **Esc keeps typed text** (item 24 of the backlog): #98, merged as `ec82d38`.
  Only the CLI changed.
- **A warning for repeated tool calls** (item 17): #99, merged as `84a1097`. Its
  server is live on Railway since 2026-12-30.
- **`v0.9.1` is prepared, not published.** Its notes are
  `docs/releases/v0.9.1.md`. No migration.
- Day 13 hasn't started.

After the merges, the live server created, opened, listed and deleted a Session.
The published `v0.9.0` started a Session on it, listed the Sessions and opened one
that the new build had made.

## Manual check, 2026-12-30

With a packaged build of the same files as `84a1097`, in tmux on macOS, against
production, with GPT-6 Luna. newcode showed 7 credits for six Sessions, one of them
in `v0.9.0`; a reply that was stopped after 5 seconds showed no number.

- **Esc:** as described in the notes in all cases: with text, then Ctrl+C and Esc;
  with an open `@` menu and an open `/` menu; during a reply; with an empty prompt.
- **An edit between test runs:** `bun test` twice, a fix, `bun test` twice. No
  warning.
- **The same file three times:** the third result had the warning in 2 of 2 tries.
  Asked what that result said, the model quoted the warning in one try. In the
  other it left it out, and quoted it when asked for it.
- **Does the model act on it? Not in this check.** Told to read a file until it
  changes, at most 8 times, it read it 8 times in 2 of 2 tries, with six warnings
  each time. The task asked for just that, so this says little about a loop that
  the model gets into by itself.

## Open

1. Whether the warning helps in a real loop. That needs an eval task that tempts a
   model to repeat itself; the 14 there are don't. Ask before running one.
2. The warning's known limits are in the release notes. What counts as a repeat for
   each tool is in `COMPARED` in `packages/ai/src/tools/repeated-calls.ts`.
3. Esc with text does nothing and says nothing during an `/undo`, because Ctrl+C
   would quit newcode then. No test covers that.
4. The published notes of `v0.9.0` have no "Install or upgrade" part, unlike the
   others.

## Suggested skills

`newcode-tool` and `tdd` for Day 13's `run_tests`, whose results the warning will
compare too.
