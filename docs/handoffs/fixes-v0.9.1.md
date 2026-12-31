# Fixes before v0.9.1: handoff

Written 2026-12-31. Every claim was true then: check the branches and PRs before acting on it. It follows `full-test-v0.9.1.md`.

## State

- Merged: the prompt, bugs 1 and 5 (#102, `bc891e6`); the installer, bug 2 (#103, `a49a622`); opening a session, bugs 3 and 4 (#104, `c017220`). Each has tests that failed before. Only the CLI and the installer changed, and there is no migration.
- **Open: #105, on the server.** When the provider refuses a message, the server keeps it, so it is back once the session is opened again. The PR is tested but not merged, because a merge deploys to Railway. `v0.9.1` works without it.
- `v0.9.1` isn't tagged or published. Its notes are in `docs/releases/v0.9.1.md`. Day 13 hasn't started.

## Next

1. The owner decides about #105 and about publishing `v0.9.1`.
2. Bugs 6 to 14 are items 25 to 33 of the backlog, with their priority.

## Worth knowing

- **Several keys can come in one write**, before React renders. What a key handler reads must be the latest value: `useLatestState` (`apps/cli/src/hooks/use-latest-state.ts`), or the text field itself. In tests, the step `write` of `apps/cli/src/testing/render-session.tsx` sends keys that way.
- **Give text back, don't drop it.** `onNotSent` in `use-chat-session.ts` takes an unsent message out of the chat and returns its text, and `markUnsent` gives back what `/undo` had noted for the model.
- **Loading goes through `load`** (`apps/cli/src/lib/load.ts`), which turns every failure into a reason that the user can read. Other requests of the CLI don't use it yet.
- The installer's tests (`scripts/install.test.ts`) use real archives in a temporary home.

## Suggested skills

`tdd` and `diagnosing-bugs` for items 25 to 33, `opentui` for 25, 29 and 30.
