# Work for v0.9.2: handoff

Written 2026-12-31. Every claim was true then: check the branches and PRs before acting on it. It follows `fixes-v0.9.1.md`.

## State

- `v0.9.1` is published, installed with the public command and checked.
- Merged since: #108 to #155. They fix bugs 6 to 14 of `docs/testing/full-test-2026-12-31.md`, items 22, 23 and 34 of the backlog, and what six rounds of tests found. There is no migration. Each fix has a test that failed before it.
- Rounds 5 and 6 found no high or medium bug. The results of all six are in `docs/testing/`.
- #151 to #155 fix what the owner found in the prepared build: the address after a payment, the colour behind a dialog, and which account `/usage` shows.
- `v0.9.2` is prepared, not published: its notes are in `docs/releases/v0.9.2.md`. **It needs the owner's yes.** Day 13 hasn't started.

## Next

1. The owner tries what only a person can: `/login` with a real browser, and buying credits.
2. The owner decides items 35 and 36 of the backlog (`docs/next_level.md`, §7).
3. Publish `v0.9.2` after the owner's yes, with the public values of `v0.9.1`. Deploy the server first, which merging does.
4. Then Day 13.

## Worth knowing

- **The lab** (`bun run lab`, `lab/README.md`) finds what tests at seams don't: keys, windows, kills, networks, the installer. `--repeat N` shows a fault that comes now and then, and `--cli <checkout>` takes another build. The screens of failures are in `lab/results/`.
- **Most first failures of a new scenario are its own.** Look at the screen before changing newcode, and at newcode before changing the scenario.
- Esc stops a turn until the prompt shows that it is idle. A scenario that wants to leave a session waits for that first.
- The in-memory Postgres of the tests mixes up parallel queries. The lab uses a real one.
- On Linux the lab runs in a container with Bun, tmux, git and Postgres. `LAB_POSTGRES` names the server, without a database.
- The lab reads colours (`backgrounds()` of a window) and small windows (`width`, `height`): look at both after a change to a dialog. Rows that don't fit are drawn over each other, so leave a `flexShrink={0}` or a list that scrolls.
- Tests that wait for a time fail under load. Wait for what is meant instead.

## Suggested skills

`diagnosing-bugs` and `tdd` for faults, `opentui` for the screen, and for Day 13 `writing-for-agents`, `newcode-tool`, `ai-sdk` and `hono`.
