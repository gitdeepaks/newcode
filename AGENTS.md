# AGENTS.md

## Workspace
- Bun workspace monorepo (`bun@1.3.13`): apps `apps/server`, `apps/cli`; packages `packages/ai` (`newcode-ai`), `packages/db` (`@newcode/db`), `packages/payments` (`@newcode/payments`), `packages/shared` (`@newcode/shared`).
- Use root scripts from the repo root: `bun run dev:server`, `bun run dev:cli`, `bun run check:server`, `bun run check:cli`, `bun run build:server`, `bun run build:cli`, `bun run db:generate`, `bun run db:push`.
- Root scripts intentionally use `bun run --cwd ./apps/<app>` rather than Bun workspace filters. This is important for OpenTUI apps because runtime asset/module resolution can depend on the current working directory being the app folder; running from the repo root can make the TUI look for generated/native/runtime files in the wrong place.
- `apps/cli/README.md` is scaffold boilerplate; trust `package.json` scripts over that README.

## App Boundaries
- `apps/server/src/index.ts` is the server entrypoint: it serves the Hono app from `apps/server/src/app.ts` with `Bun.serve()`, defaulting to `PORT=3000`.
- `apps/cli/src/index.tsx` is the CLI entrypoint: keep it focused on renderer/root setup and route to screen components from there.
- `newcode-ai` owns models, modes, prompts and tools. It has three entry points: `newcode-ai` (shared schemas and registries), `newcode-ai/server` (provider SDKs and the agent), `newcode-ai/client` (tool execution). The CLI may import `newcode-ai/server` only with `import type`; a value import pulls provider SDKs into the CLI bundle.
- Tools execute in the CLI, not on the server: the server's agent declares tools without `execute`, and the CLI runs them through `useChat` `onToolCall`. To add a tool, change `packages/ai/src/tools/specs.ts` → `runners.ts` → `registry.ts` → the mode's `allowedTools` in `modes/index.ts` → `apps/cli/src/lib/tool-summary.ts`.
- `@newcode/db` is Prisma 7 on PostgreSQL; the client is generated into the ignored `packages/db/generated` (on install and by `bun run db:generate`). After editing `schema.prisma`, run `db:generate` before typechecking.
- `@newcode/payments` wraps Polar credits; get the service from `getPaymentsService()` in `apps/server/src/lib/payments.ts` instead of constructing a Polar client.
- The `dev`/`start` scripts load the root `.env` into both apps, so the CLI process (and its `bash` tool) currently sees server secrets. Never print or log env values.

## API Requests
- When the CLI calls the server, prefer the typed Hono RPC client in `apps/cli/src/lib/client.ts` over raw `fetch` whenever possible.
- When an API consumer needs a URL string instead of making the RPC request directly, use the Hono RPC `.$url()` helper from the typed client, e.g. `client.chat[":sessionId"].$url({ param: { sessionId } }).toString()`, rather than manually concatenating server URLs and paths.
- Keep server routes chained in `apps/server/src/app.ts` and export `AppType` from the chained route value so the CLI RPC client can infer request and response types.
- For Hono request body validation, prefer `zValidator` from `@hono/zod-validator` with a Zod schema over manual `c.req.json()` parsing, `hono/validator` casts, or ad hoc `unknown` object checks.
- For client-side object parsing, prefer Zod schemas over manual `typeof`/`in` checks. This includes route state, search params, local storage payloads, and external data before rendering or branching on it.
- Use raw `fetch` only for external services or endpoints that cannot reasonably use the Hono RPC client, and keep that exception local and explicit.

## File Structure
- Use kebab-case for source filenames (`home-screen.tsx`, `prompt-text-area.tsx`), not PascalCase filenames.
- Use extensionless relative imports for internal TypeScript/TSX modules.
- Keep CLI screens and UI components separated: screens belong in `apps/cli/src/screens`, reusable components belong in `apps/cli/src/components`.
- Do not bury reusable components inside screen folders; only keep code screen-local when it is truly private to that screen.

## Code Style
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
  - Run `bun run check:cli` and `bun run check:server` before declaring a feature done; both must be clean.

## Sprint Workflow
- Before sprint work, read today's section of `docs/next_level.md` and the newest file in `docs/handoffs/` (if any), and check its claims still hold. The skill workflow is in `docs/next_level.md` §4 and §4.1.
- Domain terms live in `GLOSSARY.md` and decisions in `docs/adr/` (both created on sprint Day 1); read them, when present, before naming new modules or changing architecture.

## Verification
- No tests, linters, formatters, pre-commit hooks or PR CI exist yet; the only workflow is `.github/workflows/release-cli.yml` (manual CLI release).
- The practical verification path is typecheck then build for the touched app: `bun run check:server && bun run build:server` or `bun run check:cli && bun run build:cli`.
- Build output goes to ignored `dist/` directories.

## TypeScript Quirks
- CLI TSX depends on `apps/cli/tsconfig.json`: JSX uses `"@opentui/react"` as `jsxImportSource`.
- App TypeScript uses Bun globals (`types: ["bun"]`) and bundler module resolution.

## Commit Format
- Use Conventional Commits: `<type>(<scope>): <message>`
- Example: `feat(cli): implement React Router navigation with OpenTUI integration`
- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`
- Scope: `cli`, `server`, `ai`, `db`, `payments`, `shared`, `deps`, or `root` for repo-wide changes
