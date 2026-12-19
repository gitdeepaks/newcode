# Day 7 handoff: undo, redo, revert and diff

Written 2026-12-19, three days late: Day 7 closed without one. It is put
together from PRs #29, #30 and #45 to #49, ADR-0014 and the code, not from
notes of the day. What was built is in the Day 7 status in
`docs/next_level.md`; why undo works as it does, and its limits, are in
`docs/adr/0014-undo-a-turn-from-shadow-git-snapshots.md`.

## State

- **Core complete, and released.** `/undo` came first, in PR #30 (`de02713`,
  2026-12-13). `/redo`, "revert to here" and `/diff` followed in PR #45
  (`3be7231`, 2026-12-16) and were released in `v0.4.0` the same day.
- **Launch-lite (item 5) isn't done.** It waits for backlog 1 below.
- Trying PR #45 by hand found two wording bugs, both fixed before the release:
  a redo of several turns said "back to" like an undo (PR #46), and a turn's
  name was cut in the middle of a word (PR #48).

## Tested

- `checkpoints.test.ts` runs the store's public interface on real temporary
  folders: no git, git, and git with no commit yet.
- The real app off-screen (`chat-screen.test.ts`): `/redo`, `/diff`, and
  `/revert` followed by the next message, with the note the model gets.
- By hand in a real terminal on 2026-12-16 (tmux, the built CLI, a local
  server, Haiku 5.5): a revert across two turns, its redo, and clicking a
  message to revert.
- Read again on Day 9: no bugs found in undo, redo or revert.

## Good to know

- Undo restores files only. Commits, installs and migrations stay.
- "Revert to here" keeps the conversation and marks the messages. Turns from
  before `v0.4.0` have no message id, so only `/undo` reaches them.
- A new tool that changes files needs an entry in `checkpoints/tool-files.ts`,
  or undo misses it. The `newcode-tool` skill covers this.

## Backlog

Checked against the code on 2026-12-19; all were still open.

1. **Reading `~/.claude/CLAUDE.md` must become opt-in** (`next_level.md`,
   backlog 19). It was read by default, and sent to our server and the model
   provider. Done later that day in PR #57 and released in `v0.5.0`, so
   launch-lite can start.
2. **Launch-lite**: a README section with a GIF each for permissions and undo,
   a demo video of 2 minutes or less, and one public post.
3. **Edits without git installed** have no `/undo` and still run unasked
   (`next_level.md`, backlog 1).
4. **What a background command changes later isn't in `/undo`** (ADR-0019,
   since Day 9).
5. **Clicking a message has no automated test.** The test driver can't click,
   so the tests open the same dialog through `/revert`.

## Next

Day 8 followed: `docs/handoffs/day-08.md`.
