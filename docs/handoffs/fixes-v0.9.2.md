# Work for v0.9.2: handoff

Written 2026-12-31. Every claim was true then: check the branches and PRs before acting on it. It follows `fixes-v0.9.1.md`.

## State

- `v0.9.2` is published from `fbedb44` (2026-12-31). Its files match their checksums. With the public command it was installed fresh and over `v0.9.1`, and it answered a message on the live server.
- Merged since `v0.9.1`: #108 to #155. They fix bugs 6 to 14 of `docs/testing/full-test-2026-12-31.md`, items 22, 23 and 34 of the backlog, and what six rounds of tests found. There is no migration. Each fix has a test that failed before it.
- Rounds 5 and 6 found no high or medium bug. The results of all six are in `docs/testing/`.
- #151 to #155 fix what the owner found in the prepared build: the address after a payment, the colour behind a dialog, and which account `/usage` shows.
- The owner tried the build before: `/login` with GitHub and Google in a real browser, a test payment, `/usage`, the dialogs and a message.
- Day 13 hasn't started, and neither has `v0.9.3`.

## Next

1. `v0.9.3`: items 36 (`/help`), 40 (hints that do nothing) and 41 (suggestions) of the backlog (`docs/next_level.md`, §7).
2. Then Day 13.

## Worth knowing

- **Let the owner try a packaged build before a release.** Put it in a folder of its own, away from the installed one. It found three bugs that all tests had missed, as those looked at text and not at colours, and at the server's answer and not at where the browser went.
- The agents' git guard has tests: `scripts/block-dangerous-git.test.ts`.
- **The lab** (`bun run lab`, `lab/README.md`) finds what tests at seams don't: keys, windows, kills, networks, the installer. `--repeat N` shows a fault that comes now and then, and `--cli <checkout>` takes another build. The screens of failures are in `lab/results/`.
- **Most first failures of a new scenario are its own.** Look at the screen before changing newcode, and at newcode before changing the scenario.
- Esc stops a turn until the prompt shows that it is idle. A scenario that wants to leave a session waits for that first.
- The in-memory Postgres of the tests mixes up parallel queries. The lab uses a real one.
- On Linux the lab runs in a container with Bun, tmux, git and Postgres. `LAB_POSTGRES` names the server, without a database.
- The lab reads colours (`backgrounds()` of a window) and small windows (`width`, `height`): look at both after a change to a dialog. Rows that don't fit are drawn over each other, so leave a `flexShrink={0}` or a list that scrolls.
- Tests that wait for a time fail under load. Wait for what is meant instead.

## Suggested skills

`diagnosing-bugs` and `tdd` for faults, `opentui` for the screen, and for Day 13 `writing-for-agents`, `newcode-tool`, `ai-sdk` and `hono`.
