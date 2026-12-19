# Day 9 handoff: streaming bash and diagnostics

Written 2026-12-19 on `feat/feedback-loops`. Check the branch, PR and deploys
before acting on it. What was built is in the Day 9 status in
`docs/next_level.md`; why `bun check` comes before the language server is in
`docs/adr/0019-type-check-edits-with-bun-check-first.md`.

## State

- Built and tested, in a PR that isn't merged.
- Not tried by hand in a real terminal yet. Try: a long `bun test` (live
  lines), Esc during it, a dev server in the background, then quit.

## Review of Days 7 and 8

Read again on Day 9. `/undo`, `/redo` and "revert to here" held up. Two bugs in
the edit engine and one in the evals, each fixed with a test:

- `apply_patch` refused a patch with a blank line after a hunk, which models
  often write before the next file.
- An edit that wasn't found in a file with long lines froze the CLI: 25 s for
  1,000 lines of 2,000 characters, now 0.25 s.
- The evals signed commits with the user's key (Day 8, backlog 1).

## Before merging and releasing

- **Deploy the server first**: it declares `diagnostics`, `bash_output` and the
  new `bash` input.
- `packageManager` is now `bun@1.5.0`. CI and the release workflow read it. The
  server's host may too: check the Bun version in the build log of the deploy.
- The CLI built by Bun 1.5.0 starts on Bun 1.3.13. It wasn't tried on 1.3.3,
  the oldest version users may have.

## Backlog

1. **`@polar-sh/sdk` is set to `latest`** in `packages/payments`, so a
   `bun update` moves it from 0.48 to 1.9, a major version. Pin it.
2. **`@types/bun` is still 1.3 and 1.4.** Moving it needs care because of 1.
3. **A background command's later changes aren't in `/undo`** (ADR-0019).
4. **The model can run `diagnostics` right after an edit** that already had the
   answer. The prompt says not to; Haiku 5.5 still does it at times.
5. **Haiku 5.5 committed once without being asked** in a `type-error-feedback`
   run. Seen once in 12 runs.
6. Still open from Day 8: backlog 2 (a partial read counts as a whole one), 4
   (no scrolling from the keyboard) and 5 (reads are forgotten on restart).

## Bun 1.5 features left for later

- `bun compile`, for Day 15's single binary.
- `Bun.diff` would replace the `diff` package, but users would need Bun 1.5.
- `bun lint` and `bun fmt`: Biome does both already.

## Next

§5.1 of `docs/next_level.md`, then Day 10 (tasks, questions and sessions).
