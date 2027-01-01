# AGENTS.md

## Workspace

- Bun workspace monorepo (`bun@1.5.0`): apps `apps/server`, `apps/cli`; packages `packages/ai` (`newcode-ai`), `packages/db` (`@newcode/db`), `packages/payments` (`@newcode/payments`), `packages/shared` (`@newcode/shared`); the eval harness `evals` (`@newcode/evals`); the terminal lab `lab` (`@newcode/lab`).
- **Install**: `bun install` from the repo root. This also runs `@newcode/db`'s `postinstall` which generates the Prisma client into `packages/db/generated`. Without this step, typechecking fails.
- Root scripts (all run from repo root): `bun run dev:server`, `bun run dev:cli`, `bun run check:server`, `bun run check:cli`, `bun run check:packages`, `bun run build:server`, `bun run build:cli`, `bun run db:generate`, `bun run db:push`, `bun run db:deploy`, `bun run db:studio`, `bun run eval`.
- `bun run eval` calls real models and costs money: use the cheap default model, and Sonnet only at sprint checkpoints. See `evals/README.md`. Eval fixtures under `evals/tasks/` hold deliberately failing tests; the root `bunfig.toml` keeps them out of `bun test`.
- Root scripts intentionally use `bun run --cwd ./apps/<app>` rather than Bun workspace filters. This is important for OpenTUI apps because runtime asset/module resolution can depend on the current working directory being the app folder; running from the repo root can make the TUI look for generated/native/runtime files in the wrong place.
- `apps/cli/README.md` is scaffold boilerplate; trust `package.json` scripts over that README.

## App Boundaries

- `apps/server/src/index.ts` is the server entrypoint: it serves the Hono app from `apps/server/src/app.ts` with `Bun.serve()`, defaulting to `PORT=3000`.
- `apps/cli/src/index.tsx` is the CLI entrypoint: keep it focused on renderer/root setup and route to screen components from there.
- `newcode-ai` owns models, modes, prompts and tools. It has four entry points: `newcode-ai/env` (what the CLI needs before it loads the rest), `newcode-ai` (shared schemas and registries), `newcode-ai/server` (provider SDKs and the agent), `newcode-ai/client` (tool execution). The CLI may import `newcode-ai/server` only with `import type`; a value import pulls provider SDKs into the CLI bundle.
- Tools execute in the CLI, not on the server: the server's agent declares tools without `execute`, and the CLI runs them through `useChat` `onToolCall`. To add or change a tool, use the `newcode-tool` skill: some steps fail silently, such as permissions.
- File tools change files only through `changeFile` and `replaceFile` (`packages/ai/src/tools/file-writes.ts`), which queue changes to the same file and swap the new content in whole.
- newcode writes outside the Sandbox, and a command can put a link at any path in the Workspace, `.git` or the temporary folder. Write there through `writeFresh` (`packages/ai/src/tools/fresh-file.ts`), and call `whyNotSafe` in `git-tools.ts` before git that runs outside changes a ref or the index.
- Tools read files only through `packages/ai/src/tools/text-files.ts`: it refuses pipes and devices, which would hang, and `readTextToChange` refuses what isn't UTF-8, which a write would destroy.
- A file tool may change a file only if the agent read it this Session and it hasn't changed since (ADR-0018): it checks the `reads` that `createRunTool` is given (`packages/ai/src/edits/file-reads.ts`), through `assertSeen` (`tools/assert-seen.ts`). A refusal gives the model a small file whole, which counts as read from its next request on: code that sends requests calls `reads.startRequest()` before each. Tests that edit read the file first. Edits match through `applyEdits` (`packages/ai/src/edits/edit-engine.ts`), never by hand.
- `/undo` (ADR-0014) records the Workspace around every tool call that can change files, in a shadow git repository under `~/.local/share/newcode/checkpoints`. `openCheckpoints` (`packages/ai/src/checkpoints/checkpoints.ts`) is its interface. A file tool's record holds only the files that the tool names (`checkpoints.ts`), or `/undo` would revert what others save meanwhile. It must never write to the user's `.git`, and git commands for the shadow repository go through `runGit` in `shadow-repo.ts`.
- Commands that destroy or reach outside the project are asked about (ADR-0016). The CLI and the evals run tools only through `createGuardedRunTool` (`packages/ai/src/tools/run-tool.ts`). What is asked about is in `packages/ai/src/permissions/known-commands.ts`; add a case to `evaluate.test.ts` with each change, and give a command's options to `parseOptions` instead of matching them by pattern. Permission rules come from the user's config and answers, never from a file in the Workspace.
- A tool that shows the model a file's content is judged as `read_file` (`packages/ai/src/permissions/reading.ts`, ADR-0016), which asks about secrets; one that searches many files leaves out what `isKeptBack` in its options says, and names them. Ask `sandbox/secret-files.ts` whether a file may hold a secret: it also knows one that a command renamed, by the sandbox's mark, which the names in `sandbox/hidden-files.ts` alone miss. Check the open file too (`hasSecretMark`), and let it through only if `mayShow` has it. Commands that print one are in `permissions/secret-commands.ts`, and `git-secrets.ts` finds those in git's history.
- From the third same call in a Turn on, a tool's result warns the model that it repeats itself: `createRepeatedCalls` (`packages/ai/src/tools/repeated-calls.ts`), one for each agent, which `createGuardedRunTool` is given. A known file change in between starts the count again, and so does another result. `COMPARED` there says for each tool what of its result counts. The warning is `repeatWarning` in the output, which `modelOutputFor` gives the model, or the end of an error's text.
- `bash` and Checks see only the environment variables on the list in `packages/ai/src/permissions/shell-env.ts`, plus the user's `passEnv`. newcode starts again without the others before anything else (`apps/cli/src/start.ts`), since any program can read what another was started with. A variable that newcode itself needs goes into `OWN` in `apps/cli/src/lib/own-env.ts`, or it is gone.
- `bash` and Checks run in the Sandbox (ADR-0017): `createSandbox` (`packages/ai/src/sandbox/sandbox.ts`), with the macOS profile in `macos.ts`. Pass it to `createGuardedRunTool` and `createTurnChecker`; a command leaves it only where `permissions.check` says so. Only `"sandbox": false` in the user's config turns it off, never `--yolo` or a file in the Workspace. Without one, `bash` is asked about unless it only reads (`permissions/reads-only.ts`), and git only in the project's root; a script that sets a variable doesn't "only read" (`unsure` in `command-risk.ts`). Programs that the project's git settings name are asked about through `repositoryPrograms` (`packages/ai/src/git/repository-programs.ts`): a new git setting that starts one goes there, and what a push starts is in `push-programs.ts` next to it. `git_commit` and `git_push` look again right before they start git (`whyProgramsAreNew` in `tools/git-tools.ts`). Git that newcode runs by itself to read goes through `readOnlyGit` (`packages/ai/src/git/read-only-git.ts`), and any other takes its options from that file.
- After a turn that changed files, the CLI runs the project's own checks and sends a failure back to the model (ADR-0015). `createTurnChecker` (`packages/ai/src/checks/turn-checker.ts`) is its interface, used by the CLI and the evals. Never run a project's scripts without the user's answer for that Workspace, and keep that answer in the user's config, never in the repo.
- A program that newcode itself starts outside the Sandbox goes through `outsideProgram` (`packages/ai/src/processes/outside-program.ts`, ADR-0017), which gives its full path and a PATH without the folders that commands can write to: `Bun.spawn(["git", …])` would start a `git` that a command put in `.venv/bin`. What runs in the Sandbox keeps the user's PATH. A test that puts a program on the PATH calls `forgetWritableFolders()` first.
- `bash`, background commands and Checks start processes through `startProcessGroup` (`packages/ai/src/processes/process-group.ts`), so that stopping one also stops what it started. Long `bash` output keeps its start and end, and all of it goes to a temporary file (`tools/long-output.ts`). Esc stops the running tool through `runningTools` (`apps/cli/src/lib/running-tools.ts`). After a crash, the next start stops what was left (`stopLeftovers` in `packages/ai/src/processes/leftovers.ts`); never signal a recorded process without checking its start time. What outlives a tool call is closed in `apps/cli/src/lib/tool-services.ts`, or quitting the CLI hangs.
- Subagents (ADR-0002) are child sessions: `Session.agent` is set, and `parentId` alone is a fork. newcode's own and every limit are in `packages/ai/src/subagents/registry.ts`; `subagentTraits` (`subagent.ts` there) says what one may do, also one from an Agent File: decide that nowhere else. `call-schedule.ts` there decides which tool calls run together: only `explore`; a new tool runs alone. A child's usage is billed to the parent's turn, and server code locks the Turn row before the Session row. A stopped turn is marked closed (`turnRef` in `use-chat-session.ts`) before anything is stopped, or a late result sends the next request. Test parallel requests on a real Postgres: the in-memory one mixes them up.
- Slash commands and agents from the user's and the project's files (ADR-0020): `loadCommands`, `loadAgents`, `allowFile` and `renderCommand` in `packages/ai/src/definitions/`. Nothing of a project's file may be sent before the user said yes to its exact text, its name included: text like `/name` is checked against the files again before it is sent, and the project tree leaves them out. What builds a message or a request takes a `TrustedCommand` or `TrustedAgent`, which only `trust.ts` there makes (`allowFile`, which asks, and `trustedOnly`, for files with a yes), and the file isn't read again after the question. The answers are in the user's config (`apps/cli/src/lib/trusted-files.ts`). A write to such a file is always asked about: `definition-places.ts` says where they are. `` !`…` `` in a file runs only through `createGuardedRunTool`, in a Turn that is open already (`runCommand` in `use-chat-session.ts`), and what was typed never gets into it. The template is split once (`template.ts`) and then filled in; never parse text that was filled in. Text from such a file goes through `plainLine` before it is shown, or `spellOut` where the user has to judge it, in lines measured with `textWidth` (`apps/cli/src/lib/text-width.ts`): OpenTUI cuts off what it draws wider. `@file` refuses what the Sandbox hides (`sandbox/hidden-files.ts`), links that lead out of the Workspace and large files, which `read_file` doesn't.
- An Agent File can only narrow (ADR-0020). Its limits are a second evaluation in `withLimits` (`packages/ai/src/permissions/limits.ts`), where the stricter answer counts: never add them to the user's rules. `baseModeOf` and `agentModel` (`definitions/agent-definition.ts`) work out its Mode and model on both sides; the server believes neither from a request. In the CLI, `useAgents` holds the selection, and `take` is the only way from it to a `TurnAgent` (`apps/cli/src/lib/turn-agent.ts`), which a Turn keeps for all of its requests, tools and Subagents: read `turnRef.current.agent` there, never the selection. The server names the agent in the `x-newcode-agent` header, and the CLI takes no reply without it.
- A Subagent from an Agent File is saved whole in its Child Session (`Session.agentDefinition`) when that is made, and the server goes by that alone. The CLI tells the model only of those in `TurnAgent.subagents`, which `take` fills with files that have a yes; the names go into `task` through `taskTool` (`tools/task-tool.ts`).
- A stored `task` call can name a Subagent that this version doesn't know, so `taskInput` takes any name and only `taskTool` limits it. Read stored messages with `storedCodingTools`; what the model may call uses `allCodingTools`. Show the name with `subagentLabel`.
- Edits report the type errors in their file (ADR-0019): `createDiagnostics` (`packages/ai/src/diagnostics/diagnostics.ts`) asks `bun check`, then the language server. Always pass `--no-script` to `bun check`, or it runs the project's own `check`. The language server runs project code, so it needs the Sandbox and the user's yes to Checks.
- A new `data-*` message part needs a schema in `packages/ai/src/message-data.ts`, and the server has to be deployed before the CLI that sends it.
- JSON that goes to Postgres or a model provider and holds text from outside goes through `storableJson` or `withStorableText` (`packages/db/src/plain-json.ts`): both refuse a NUL and half of an emoji.
- `@newcode/db` is Prisma 7 on PostgreSQL; the client is generated into the ignored `packages/db/generated` (on install and by `bun run db:generate`). After editing `schema.prisma`, add a migration under `packages/db/prisma/migrations` (applied with `bun run db:deploy`) and run `db:generate` before typechecking.
- `@newcode/payments` wraps Polar credits; get the service from `getPaymentsService()` in `apps/server/src/lib/payments.ts` instead of constructing a Polar client.
- Billing lives in `apps/server/src/lib/billing.ts` (ADR-0005): every model call must leave a `UsageRecord`, Polar gets one event per turn, and the agent needs a `spendLimit` so a reply stays within the user's credits. `costUsd` is always provider cost; users are shown credits.
- The server's `dev` script loads the root `.env`. The CLI's goes through `apps/cli/scripts/dev.ts`, which passes on only the CLI's own settings; a new CLI setting has to be added there. Never print or log env values.
- The user's login: only `createAuth` (`apps/cli/src/lib/auth/auth.ts`) reads, renews and writes `auth.json`; the CLI's own is `auth` in `user-auth.ts`. A refresh token counts once, so all callers and windows wait for the same renewal. `unreachable` is no sign-out: say so in other words.
- `ChatMessage` is a `memo`, or a long chat is drawn whole for every piece of a reply: give it only props that stay the same while a message does, and no new objects or functions.

## API Requests

- When the CLI calls the server, prefer the typed Hono RPC client in `apps/cli/src/lib/client.ts` over raw `fetch` whenever possible.
- When an API consumer needs a URL string instead of making the RPC request directly, use the Hono RPC `.$url()` helper from the typed client, e.g. `client.chat[":sessionId"].$url({ param: { sessionId } }).toString()`, rather than manually concatenating server URLs and paths.
- Keep server routes chained in `apps/server/src/app.ts` and export `AppType` from the chained route value so the CLI RPC client can infer request and response types.
- For Hono request body validation, prefer `zValidator` from `@hono/zod-validator` with a Zod schema over manual `c.req.json()` parsing, `hono/validator` casts, or ad hoc `unknown` object checks.
- For client-side object parsing, prefer Zod schemas over manual `typeof`/`in` checks. This includes route state, search params, local storage payloads, and external data before rendering or branching on it.
- A key of the prompt or a screen is defined in `apps/cli/src/lib/keys.ts`, and a slash command in `prompt-commands.ts` there: `/help` lists both. Handle the key with `isKey`, so that the help stays true.
- The prompt takes text while a reply runs. A dialog that opens without the user asking for it, such as a question of the agent, sets `comesUnasked` in `useTuiLayer`, or keys typed for the prompt answer it.
- A request of the CLI goes through `load` (`apps/cli/src/lib/load.ts`), and what went wrong is told in the words of `apps/cli/src/lib/failure.ts`. An error of `fetch` is written for programmers: never show its message.
- Chat requests go through `fetchReply` or `fetchAsAgent` (`apps/cli/src/lib/agent-reply.ts`), which take only a reply of newcode's server: a network's sign-in page comes with status 200 too.
- The CLI writes the user's config through `replaceFile` (`apps/cli/src/lib/replace-file.ts`), so that a kill leaves the old one whole.
- Use raw `fetch` only for external services or endpoints that cannot reasonably use the Hono RPC client, and keep that exception local and explicit.

## File Structure

- Use kebab-case for source filenames (`home-screen.tsx`, `prompt-text-area.tsx`), not PascalCase filenames.
- Use extensionless relative imports for internal TypeScript/TSX modules.
- Keep CLI screens and UI components separated: screens belong in `apps/cli/src/screens`, reusable components belong in `apps/cli/src/components`.
- Do not bury reusable components inside screen folders; only keep code screen-local when it is truly private to that screen.

## Code Style

- Formatter is Biome (`biome.json`): 2-space indent, 80-char line width, double quotes, semicolons always, trailing commas. Run `bun run format` to auto-fix; `bun run lint` to check without writing.
- Do not use IIFEs (e.g. `(async () => { ... })()`). Define a named function and call it normally instead — it reads better in stack traces, is easier to debug, and keeps intent obvious. This applies especially to async work inside `useEffect`.

## Building Features & Scaling

- This stack is Hono RPC (server) + OpenTUI/React (CLI) + AI SDK (chat/agents). Whenever you add features, refactor, or scale any part of the project, consult the relevant skills first and prefer their idiomatic patterns over ad-hoc solutions:
  - `hono` skill — for routes, middleware, validation (`zValidator`), streaming, and the RPC client. We rely on Hono RPC for end-to-end types between server and CLI.
  - `opentui` skill — for any CLI/TUI work: components, layout, keyboard handling, the React reconciler, animations.
  - `ai-sdk` skill — for `streamText`, `useChat`, tool calling, structured output, providers, and chat transports.
  - `bun` skill — for Bun runtime APIs, `bun test`, and bundling; `prisma-client-api` skill — for Prisma queries and schema changes.
- End-to-end type safety is non-negotiable. The chain is: Zod schemas validate inputs → chained Hono routes export `AppType` → `hc<AppType>` in `apps/cli/src/lib/client.ts` infers request/response types → CLI consumers use those inferred types directly. Do not break that chain.
  - Do not weaken types with `any`, `as unknown as T`, non-null `!`, or `?? ""`/`?? 0` fallbacks just to silence errors. If TypeScript complains, fix the underlying shape (narrow with a guard, capture into a `const`, add a Zod schema, or fix the route).
  - Never bypass the typed RPC client with raw `fetch` to a hardcoded path — that severs inference. The only exception is genuinely external services, kept local and explicit (see API Requests).
  - Run the full Verification steps below before declaring a feature done.

## Skills and Daily Ritual

- Before sprint work, read §5.1 of `docs/next_level.md` (the current order), the section it points to, and the newest file in `docs/handoffs/` (if any), and check its claims still hold. The skill workflow is in `docs/next_level.md` §4 and §4.1.
- Domain terms live in `GLOSSARY.md` and decisions in `docs/adr/`; read them before naming new modules or changing architecture.
- End each sprint day with `/handoff` and move its output into `docs/handoffs/day-NN.md`.

## Agent skills

Project skills live in `.claude/skills/`, pinned in `skills-lock.json`; restore them with `npx skills install`.

### Issue tracker

GitHub Issues on `gitdeepaks/newcode` (a public repo) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` plus `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Verification

- Before declaring work done, run `bun run verify` from the repo root: `bun run check` (server, CLI and every package), `bun run lint` (Biome lint, format and import order), `bun test --parallel`, then both builds. The `check` scripts run `bun check --no-script`. All must pass.
- `bun run format` applies Biome fixes. Biome's `a11y` rules are off for `apps/cli` because OpenTUI elements are not DOM.
- Tests are `*.test.ts` files next to the module they cover; run one with `bun test <path>`. Test public interfaces against real temp directories; don't mock internals. Tests that need the database await `startTestDatabase()` from `@newcode/db/testing` (in-memory Postgres, real migrations) before they `await import` anything that loads `@newcode/db`; see `apps/server/src/routes/chat.test.ts`. Code that spawns git for a test passes `env: withoutGitEnv()` from `@newcode/shared`: in the pre-commit hook, git's own variables would otherwise point it at this repo.
- `bun run lab [words of a name]` runs the packaged CLI in tmux against a real server with a scripted model (`lab/README.md`). Run it after a change to keys, sign-in, sessions, the installer or what the screen shows; it isn't part of `verify`. It calls no model and costs nothing.
- CI (`.github/workflows/ci.yml`) runs the same steps on every PR and on pushes to `master`. A Husky pre-commit hook runs lint-staged (Biome on staged files), `bun run check` and `bun test --parallel`.
- Agents in Claude Code are blocked by `.claude/hooks/block-dangerous-git.sh` from force pushes, direct pushes to `master`/`main`, `reset --hard`, `clean -f`, `branch -D`, and `checkout .`/`restore .`. Push feature branches and open a PR.
- Build output goes to ignored `dist/` directories.

## TypeScript Quirks

- CLI TSX depends on `apps/cli/tsconfig.json`: JSX uses `"@opentui/react"` as `jsxImportSource`.
- App TypeScript uses Bun globals (`types: ["bun"]`) and bundler module resolution.

## Commit Format

- Use Conventional Commits: `<type>(<scope>): <message>`
- Example: `feat(cli): implement React Router navigation with OpenTUI integration`
- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`
- Scope: `cli`, `server`, `ai`, `db`, `payments`, `shared`, `deps`, or `root` for repo-wide changes
