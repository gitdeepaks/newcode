# Day 9 handoff: streaming bash and diagnostics

Written 2026-12-19, after the merge. Check the deploys before acting on it.
What was built is in the Day 9 status in `docs/next_level.md`; why `bun check` comes before the language server is in
`docs/adr/0019-type-check-edits-with-bun-check-first.md`.

## State

- Merged in PR #53 (`e2ca5e2`) and PR #54 (`734f36d`). Released in
  `v0.5.0` (2026-12-19).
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

## Before releasing

- **Deploy the server first**: it declares `diagnostics`, `bash_output` and the
  new `bash` input.
- `packageManager` is now `bun@1.5.0`. CI, the release workflow and Railway all
  read it; the user checked Railway's preview build.
- Users may still have Bun 1.3.3. There, edits report type errors only if the
  project has `typescript-language-server`, on macOS, with Checks allowed. Say
  in the release notes that type errors after edits need Bun 1.5. CI runs the
  tools and the built CLI on 1.3.3.

## Backlog

1. **`@types/bun` is `latest`** in every package, locked at 1.3 and 1.4. A
   `bun update` would move it. `@polar-sh/sdk` is pinned to `^0.48.1`; moving
   to 1.x is a major upgrade of billing code, and a task of its own.
2. **A background command's later changes aren't in `/undo`** (ADR-0019).
3. **The model can run `diagnostics` right after an edit** that already had the
   answer. The prompt says not to; Haiku 5.5 still does it at times.
4. **Haiku 5.5 committed once without being asked** in a `type-error-feedback`
   run. Seen once in 12 runs.
5. Still open from Day 8: backlog 2 (a partial read counts as a whole one), 4
   (no scrolling from the keyboard) and 5 (reads are forgotten on restart).

## Bun 1.5 features left for later

- `bun compile`, for Day 15's single binary.
- `Bun.diff` would replace the `diff` package, but users would need Bun 1.5.
- `bun lint` and `bun fmt`: Biome does both already.

## Next

§5.1 of `docs/next_level.md`, then Day 10 (tasks, questions and sessions).
