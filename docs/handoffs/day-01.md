# Day 1 handoff: foundation and quality gates

Written 2026-12-09, end of Day 1. Claims below were true at commit `30ab023` on
`sprint/d1-foundation`; re-check them before relying on them.

## State

- PR #2 (`sprint/d1-foundation` → `master`) is open and CI is green. It closes
  issue #1. Not merged.
- `bun run verify` passes locally: typecheck (server, CLI, every package),
  Biome with zero diagnostics, 31 tests, both builds.
- The scope is `docs/next_level.md` §6 Day 1. What shipped, by commit:
  - strict TS flags (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
    `noImplicitOverride`) fixed without casts
  - Biome, `bun test`, and a package typecheck
  - tests for the tool runners, the workspace sandbox and modes
  - CI, Husky pre-commit, and the Claude Code git guardrail hook
  - `GLOSSARY.md`, ADR-0001, and `docs/agents/*`
  - the code-review fixes and a lockfile regenerated with Bun 1.3.13

## App-level smoke test (done before the push)

The server ran locally on `:3999` with the root `.env`. The CLI ran from source
in a throwaway git workspace. Every item below behaved correctly:

- Server: unauthenticated `/sessions`, `/chat/:id` and `/payments/balance`
  return 401.
- Home screen: the logo, the signed-in line, and Tab toggling Build ↔ Plan.
- Slash popover: `/model`, `/theme` and `/usage` (Polar sandbox credits)
  dialogs open and close with Esc. `/sessions` lists sessions from Neon; the
  first load is slow because of a DB cold start. `/new` returns home.
- The `@src/ma` mention popover finds `src/math.ts`, and Enter inserts it.
- Chat: the turn streams; `read_file`, `edit_file` and `bash` run in the CLI;
  the edit lands on disk; the recommended-prompt placeholder appears after the
  turn.
- Plan mode: asked to `delete_file`, the agent answered "BLOCKED" and the file
  survived.
- Esc mid-stream stops the response and it does not resume.
- Reopening a session from `/sessions` hydrates its history, including a
  cancelled partial reply.

How it was driven: the real `<App />` in `testRender` from
`@opentui/react/test-utils`, with `mockInput` and `mockMouse` behind a small
HTTP loop. A PTY plus pyte emulator rendered the screen but never delivered
keys, on `master` too. tmux is unavailable because Homebrew refuses an
untrusted `mongodb/brew` tap on this machine. The driver was not committed;
D15 (e2e) is the place to turn it into a real test harness.

## Found, not fixed (same on `master`, so not Day 1 regressions)

1. Under the headless renderer the composer textarea is not focused at start:
   keys reach layer handlers (Tab works), but typing does nothing until the
   composer is clicked. It is unconfirmed in a real terminal. Look at
   `focused={isActiveLayer && !disabled}` in
   `apps/cli/src/components/prompt-text-area.tsx` and the layer order in
   `apps/cli/src/lib/tui-layer-manager.tsx`.
2. Durations after hydration disagree with the live ones (live 7.3s, reloaded
   3.5s). `getResponseDurations` subtracts stored `createdAt` values, so the
   server stamps the assistant message before the stream ends. This belongs to
   D10 (sessions).
3. `<ChatSessionScreen key={sessionId}>` was deferred to D10 because it changes
   behaviour.
4. The server logs a pg `sslmode` deprecation warning for the Neon URL.

## Environment notes

- The local Bun is 1.4.5 and `packageManager` pins 1.3.13. Regenerate
  `bun.lock` with `npx -y bun@1.3.13 install`, or CI's frozen install fails.
- The Railway check failed on `master` before this branch. On the last push it
  reported "No deployment needed".
- `scripts/install.sh` has an uncommitted user edit; leave it alone.
- The smoke test created one real session in the dev DB ("Read @src/math.ts
  …"). Delete it from `/sessions` with ctrl+d if unwanted.

## Next

Day 2 in `docs/next_level.md` §6: the agent loop (C1 C2 C3 C4 C9). Suggested
skills: `/to-tickets`, `/tdd` (`buildModelContext` and `toChatError` are the
seams), `ai-sdk`, and `/code-review` before the push. Re-run the app smoke test
above before pushing, as the user asked on Day 1.
