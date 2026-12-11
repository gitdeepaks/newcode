# Day 3 handoff: project context (C10)

Written 2026-12-11, end of Day 3. Claims below were true at commit `680d056`
on `sprint/d3-project-context` (plus this docs commit); re-check them before
relying on them.

## State

- Branch `sprint/d3-project-context`, PR to `master` open. `bun run verify`
  passes.
- Commits:
  - `211aa44` feat(cli): discover project instructions
  - `91587cf` feat(ai): provider-aware system prompts
  - `52513ea` fix(ai): say instruction files are already in the prompt
  - `680d056` feat(cli): /init command
- All four "Must ship" items landed:
  1. **`discoverProjectContext`** (`packages/ai/src/project-context/`,
     exported from `newcode-ai/client`, so it runs in the CLI).
     - It collects `AGENTS.md`, or `CLAUDE.md` in the same directory, plus
       `.newcode/instructions.md`, from the git root down to the workspace.
     - It adds the user's `~/.config/newcode/AGENTS.md`, or
       `~/.claude/CLAUDE.md` if that doesn't exist.
     - It builds an environment block: directory (home shown as `~`), OS,
       shell, date, git branch and changed-path count, and the tree to
       depth 2 with gitignored files left out (at most 1,600 characters).
     - Caps: 24,000 characters per file, 48,000 in total. The total is spent
       nearest file first, so the most general files get cut.
     - It never throws.
  2. **`projectContext` in the chat body**, validated by a shared Zod schema
     with the same caps (`projectContextSchema`, nullable with a default, so
     older CLIs still work). The CLI discovers it once per session, which
     keeps the system prompt and its prompt cache stable. The eval runner
     sends it too, without the user's own files.
  3. **`getSystemInstructions({ mode, model, projectContext })`**: XML-tagged
     sections for Anthropic, Markdown headings for OpenAI. It has an
     explicit tool-use policy: read before edit, parallel independent
     calls, verify after edit, don't re-read what's in context.
     - Rules appear only when the mode has their tools.
     - Plan mode ends by asking for a plan instead of a change report.
     - Four inline snapshots, reviewed by hand, cover each provider and mode.
  4. **`/init`**: a new session in build mode with `INIT_PROMPT` (shared in
     `newcode-ai`). Session creation moved into a `useStartSession` hook,
     shared with the home screen.
- Also fixed: `git_status` reported the branch as "No commits yet on main"
  in a repository without commits.

## Checks run

- **Acceptance** (Sonnet, in a worktree of this repo, through the local
  server with the chat screen's transport). The task was "Add a
  formatBytes(bytes) utility to packages/shared … and add a test":
  - The agent wrote `format-bytes.ts` and `format-bytes.test.ts`, imported
    `./format-bytes`, and checked its work with `bunx biome check`, as
    `AGENTS.md` asks.
  - A control run without project context *also* used kebab-case and
    extensionless imports, copied from the surrounding code. So the
    acceptance criterion is met, but this task can't show the
    instructions caused it.
- **A test that tells the two apart** (Haiku): a tiny repo whose `AGENTS.md`
  asks for snake_case filenames and an SPDX header line.
  - With context: `src/reverse_string.ts`, starting with the SPDX line.
  - Without context: `src/reverseString.ts`, no header.
  - With context the agent first read `AGENTS.md` with a tool, although it
    was already in the prompt; fixed in `52513ea`.
- **`/init` prompt** (gpt-5.5, so the OpenAI prompt variant ran live) on a
  copy of the `rename-across-files` fixture. It wrote an accurate
  `AGENTS.md`: real commands (including one test file), layout and code
  style. It said plainly there are no build, typecheck or lint scripts,
  instead of inventing them.
- **Haiku eval** at `680d056` (`docs/results.md`): 5/5, $0.12 (Day 2 mean
  5/5, $0.17), with fewer requests on most tasks.

## Not checked

- `/init` from the TUI itself (no tmux on this machine). The command runs
  the same `useStartSession` call as the home screen, and the prompt and
  mode were tested through the driver. Someone needs to type `/init` in
  the app once.
- No Sonnet eval today; Day 2's checkpoint stands.

## Findings

- **Connection errors aren't retried.** In the Haiku eval, a request hung
  for 2 minutes and then failed with `ECONNRESET`. The Day 2 retry policy
  acts on HTTP statuses only, so a thrown `fetch` or a hung connection is
  neither retried nor timed out. Added as backlog item 14 in
  `docs/next_level.md`.
- The project context's tree and date are fixed for a session. A file
  `/init` writes reaches the agent from the next session on.

## Next

- Merge the PR, then mark Day 3 complete in `docs/next_level.md`.
- Day 4 (context economy: token meter and compaction).
