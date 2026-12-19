# newcode

Terminal-native AI pair programmer. newcode is a keyboard-first coding agent that runs in your terminal, connects to a Bun/Hono API, persists sessions in PostgreSQL, and meters usage through a credit-based billing backend.

The project is organized as a Bun workspace with separate apps for the CLI and API, plus shared packages for AI orchestration, persistence, payments, and common types.

## Highlights

- Interactive terminal UI built with OpenTUI, React 19, and React Router memory routing.
- Hono API running on Bun with typed RPC access from the CLI.
- AI SDK 6 integration with Anthropic and OpenAI model support.
- Build and plan modes with server-controlled tool access.
- Local workspace tools for reading, editing, searching, deleting, and running commands.
- Clerk OAuth login from the CLI using Authorization Code + PKCE.
- PostgreSQL persistence through Prisma 7 and `@prisma/adapter-pg`.
- Polar-powered credit checkout, balance checks, and usage ingestion.

## Requirements

- Bun 1.5 or later. (The released CLI runs on Bun 1.3.3 or later.)
- PostgreSQL, reachable through `DATABASE_URL`.
- A Clerk application configured for OAuth Authorization Code + PKCE.
- A Polar workspace with a product and credits meter if you want billing flows to work locally.
- Provider API keys for the models you plan to use, such as Anthropic or OpenAI.

## Apps

### `@newcode/cli`

The terminal application. It renders the chat UI, manages local authentication state, starts the Clerk browser login flow, executes workspace tools on the user's machine, and streams assistant responses through the server.

Useful scripts:

```bash
bun run dev:cli
bun run build:cli
bun run check:cli
```

The CLI package exposes a `newcode` binary. After building it, you can link it into your shell with Bun. See [Build and Link the CLI](#build-and-link-the-cli).

### `@newcode/server`

The API server. It exposes Hono routes for chat, sessions, payments, and auth-protected resources. It validates requests with Zod, verifies Clerk tokens, checks credit balances, invokes the AI agent, streams UI messages, and persists chat history.

Useful scripts:

```bash
bun run dev:server
bun run build:server
bun run check:server
```

By default, the server listens on `http://localhost:3000`. Set `PORT` to use a different port.

## Packages

### `newcode-ai`

Shared AI package used by both the server and CLI. It defines model metadata, provider routing, agent instructions, mode configuration, tool schemas, tool runners, and client-side tool-call handling.

Exports:

- `newcode-ai`: shared model, mode, and tool definitions.
- `newcode-ai/server`: server-side agent and provider setup.
- `newcode-ai/client`: CLI-side tool execution integration.

### `@newcode/db`

Database package built on Prisma 7, PostgreSQL, and `@prisma/adapter-pg`. It owns the Prisma schema and exports the database client used by the server.

Useful scripts:

```bash
bun run db:generate
bun run db:push
bun run db:deploy
bun run db:studio
```

### `@newcode/payments`

Payments and credits package backed by Polar. It loads Polar configuration, creates credit checkouts, reads customer credit balances, and ingests usage events.

### `@newcode/shared`

Shared cross-package types and utilities used where CLI, server, and internal packages need the same definitions.

## Environment

Start by creating a local environment file from the checked-in example:

```bash
cp .env.example .env
```

The development scripts load `.env` from the repository root. Keep secrets in `.env`; do not commit them.

`.env.example` documents the required baseline variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string used by Prisma. |
| `ANTHROPIC_API_KEY` | Anthropic API key for Claude models. |
| `OPENAI_API_KEY` | OpenAI API key for OpenAI models. |
| `CLERK_FRONTEND_API` | Clerk Frontend API URL used by the CLI OAuth flow. |
| `CLERK_OAUTH_CLIENT_ID` | OAuth client id used by the CLI login flow. |
| `CLERK_OAUTH_CLIENT_SECRET` | OAuth client secret placeholder for confidential flows. |
| `CLERK_OAUTH_REDIRECT_URI` | OAuth redirect URI. Defaults to `http://127.0.0.1:8976/oauth/callback`. |
| `CLERK_PUBLISHABLE_KEY` | Clerk publishable key used by the server auth middleware. |
| `CLERK_SECRET_KEY` | Clerk secret key used by the server auth middleware. |
| `POLAR_ACCESS_TOKEN` | Polar API token. |
| `POLAR_PRODUCT_ID` | Polar product id for credit checkout. |
| `POLAR_SERVER` | Polar environment, either `sandbox` or `production`. Defaults to `sandbox`. |
| `POLAR_CREDITS_METER_ID` | Polar meter id used to read and ingest credits. |

Additional optional variables:

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port. Defaults to `3000`. |
| `SERVER_URL` | CLI API base URL. Defaults to `http://localhost:3000`. |
| `APP_URL` | Base URL used for Polar checkout success and cancel redirects. Defaults to `http://localhost:3000`. |
| `XDG_CONFIG_HOME` | Overrides where the CLI stores local auth/config files. |

## Local Development

Install dependencies from the repository root:

```bash
bun install
```

Create and fill your `.env` file:

```bash
cp .env.example .env
```

Generate Prisma Client and create the tables in your PostgreSQL database:

```bash
bun run db:generate
bun run db:deploy
```

`db:deploy` applies the migrations in `packages/db/prisma/migrations`. If your database was created with `db:push` before migrations existed, mark the first one as applied once, then deploy:

```bash
(cd packages/db && bunx --bun prisma migrate resolve --applied 0_init)
bun run db:deploy
```

Start the API server in one terminal:

```bash
bun run dev:server
```

Start the CLI in another terminal:

```bash
bun run dev:cli
```

The CLI expects the API at `http://localhost:3000` unless `SERVER_URL` is set. The server expects `DATABASE_URL`, Clerk configuration, model provider keys, and Polar configuration when the corresponding routes are used.

## Build and Link the CLI

Build the CLI bundle from the repository root:

```bash
bun run build:cli
```

The package binary points to `apps/cli/bin/newcode`, which imports the built output from `apps/cli/dist`. After building, link the CLI package globally with Bun:

```bash
bun link --cwd apps/cli
```

You can then run the CLI from any workspace:

```bash
newcode
```

If you change CLI source after linking, rebuild before running the linked binary again:

```bash
bun run build:cli
newcode
```

To remove the global link later:

```bash
bun unlink @newcode/cli
```

## Public CLI Install

The public CLI is distributed through GitHub Releases. The installer downloads the correct release tarball for your machine, installs it into `~/.newcode`, and links the `newcode` command into `~/.local/bin`.

The installed CLI requires Bun 1.3.3 or newer on your machine.

Install Bun first if needed:

```bash
curl -fsSL https://bun.sh/install | bash
```

Install the latest `newcode` release:

```bash
curl -fsSL https://github.com/gitdeepaks/newcode/releases/latest/download/install.sh | sh
```

If `~/.local/bin` is already in your `PATH`, run:

```bash
newcode
```

If your shell cannot find `newcode`, add `~/.local/bin` to your `PATH` and restart your terminal:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

For zsh users, persist it with:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

To install a specific release tag:

```bash
curl -fsSL https://github.com/gitdeepaks/newcode/releases/download/v0.2.0/install.sh | NEWCODE_VERSION=v0.2.0 sh
```

To reinstall or upgrade later, run the latest install command again.

Supported release assets currently follow this naming pattern:

```text
newcode-darwin-arm64.tar.gz
newcode-darwin-x64.tar.gz
newcode-linux-x64.tar.gz
```

## Publishing A CLI Release

The simplest release path is the manual GitHub Actions workflow in `.github/workflows/release-cli.yml`.

To publish a release:

1. Write the release notes in `docs/releases/<tag>.md`, merge everything to `master` and wait for CI.
2. Deploy the server first, and check that it runs that commit. An older server can reject what a newer CLI sends.
3. On GitHub, go to **Actions** > **Release CLI** > **Run workflow**, with the branch `master`.
4. Fill in:
   - the tag, like `v0.2.0`
   - the deployed API URL, like `https://api.example.com`
   - the Clerk Frontend API URL (`CLERK_FRONTEND_API`) and OAuth client id (`CLERK_OAUTH_CLIENT_ID`) of the instance that the deployed server uses. They end up in the CLI, so they aren't secrets. Never enter the Clerk secret key.
   - the redirect URI, which is right as it is unless you changed it in Clerk
5. Run the workflow. Each build starts the packaged CLI before it is uploaded.

The workflow builds and publishes these release assets:

```text
install.sh
newcode-darwin-arm64.tar.gz
newcode-darwin-x64.tar.gz
newcode-linux-x64.tar.gz
```

If you want to build a single release tarball locally instead, run this from the repository root:

```bash
SERVER_URL=<deployed-api-url> CLERK_FRONTEND_API=<url> CLERK_OAUTH_CLIENT_ID=<id> bun run package:cli-release
```

This writes a platform-specific artifact to `release/`, for example:

```bash
release/newcode-darwin-arm64.tar.gz
```

Upload that artifact and `scripts/install.sh` to a GitHub Release for this repository.

The CLI API endpoint is embedded at build time through `SERVER_URL`. The release flow does not require `www.newcodetui.in`; use whichever deployed API URL is active for that release.

## Building and Checking

Run app-specific type checks:

```bash
bun run check:server
bun run check:cli
```

Build app bundles:

```bash
bun run build:server
bun run build:cli
```

Database commands are available from the root workspace:

```bash
bun run db:generate
bun run db:push
bun run db:deploy
bun run db:studio
```

## Authentication

The CLI uses Clerk OAuth with PKCE. The default redirect URI is:

```text
http://127.0.0.1:8976/oauth/callback
```

Configure the same redirect URI in Clerk and in `.env`. When you run `/login` in the CLI, newcode opens the system browser, receives the callback on localhost, exchanges the code for tokens, and stores local credentials in the CLI config directory.

## Billing

Billing is implemented with Polar credits. A turn costs twice what its model calls cost the provider (a 50% margin, `TARGET_GROSS_MARGIN` in `packages/ai/src/models.ts`), at $0.02 a credit, rounded up to whole credits and charged once when the turn ends. A turn the model never answers costs nothing. The balance limits how long a reply can get, so a turn can start with a few credits; the CLI warns when that limit applies, and says so if it cuts a reply off.

`/budget 50` caps a session at 50 credits, and `/usage` shows the last week's credits by model and session. The reasoning is in `docs/adr/0005-charge-measured-cost-once-per-turn.md`.

For local development, use Polar sandbox credentials and set `POLAR_SERVER=sandbox`.

## Undoing Changes

`/undo` puts back every file the agent changed in its last turn, including what its shell commands changed. Run it again to go back another turn, up to seven days. Files you changed since are left alone.

`/redo` takes back the last undo, until you send your next message. To go back several turns at once, click one of your messages, or pick it with `/revert`: its turn and every later one are undone in one step, and `/redo` takes all of them back. The conversation stays as it was; the agent is told which files were put back.

`/diff` shows what the last turn changed, file by file. From a message, press `d` to see what its turn changed.

**It restores files only.** Commits, installs and migrations the agent ran are not undone. It needs git installed, but works in folders that aren't git repositories.

The snapshots are in `~/.local/share/newcode/checkpoints`, take up to about 1 GB, and never leave your machine. They include small ignored files such as `.env`, so only your user can read the folder. Deleting it is safe. The limits and reasons are in `docs/adr/0014-undo-a-turn-from-shadow-git-snapshots.md`.

## Permissions

newcode asks before the agent runs a command that deletes files, discards work or reaches outside the project, such as `rm`, `git push`, `git reset --hard` or `npm publish`. You can allow it once, for the session or for the project, or say no and tell the agent what to do instead. File edits in the project run without a question, since `/undo` puts them back.

**The questions aren't a sandbox.** They know common commands, and a harmful one that they don't know will run. So will the project's own scripts and tests.

### The sandbox

On macOS, the agent's commands and the Checks run in a sandbox that the system enforces, also for the project's own scripts and tests. They can write only to the project, the temporary folders and newcode's cache. They can't read `.env` files, keys, `~/.ssh` or `~/.aws`, can't reach Docker, ssh-agent or `tmux` through their sockets, and can't start or steer other apps. The network is open. Bun is told not to load `.env`; a test that needs a value from it gets it through `passEnv`.

When the sandbox stops something the task needs, the agent asks you to run that command outside it. The agent commits and pushes with tools of their own, `git_commit` and `git_push`, which run git outside the sandbox, so signed commits and SSH remotes work, and run the project's hooks inside it. They never amend or force, and a push is asked about as before. A fetch over SSH has to ask to leave.

It is on by default, and `--yolo` keeps it. Only `"sandbox": false` in `~/.config/newcode/config.json` turns it off. Without a sandbox (Linux for now, Windows, or turned off), every session starts with a warning, and newcode asks before any command that isn't known to only read. The design is in `docs/adr/0017-hold-commands-in-an-os-sandbox.md`.

- `/permissions` shows what you allowed and takes it back.
- `newcode --yolo` never asks. A few commands are refused even then, such as `sudo` or deleting your home folder, and no command leaves the sandbox.
- Commands see only common environment variables such as `PATH` and `HOME`, so your API keys stay out of reach. When a command seems to fail for lack of one, newcode says which and how to share it: add its name to `passEnv` in `~/.config/newcode/config.json`. That works at once, without a restart.

Your own rules go in `~/.config/newcode/config.json`. The last rule that matches wins. newcode never reads permissions from a project's files.

```json
{
  "permissions": [
    { "effect": "allow", "tool": "bash", "match": "git push" },
    { "effect": "ask", "tool": "edit_file", "match": "**/*.sql" },
    { "effect": "deny", "tool": "bash", "match": "docker *" }
  ],
  "passEnv": ["DATABASE_URL"]
}
```

The reasons and limits are in `docs/adr/0016-ask-before-what-cannot-be-undone.md`.

## Instruction Files

With each message, newcode sends the model the instructions that apply, through the newcode server:

- the project's `AGENTS.md` (or `CLAUDE.md`) and `.newcode/instructions.md`, from the root of the git repository down to your folder;
- your own `~/.config/newcode/AGENTS.md`, if you have one.

A file that is a link is read only if it leads to a file in the same repository, or, for your own, in `~/.config/newcode`.

Your `~/.claude/CLAUDE.md` is not read unless you ask for it in `~/.config/newcode/config.json`. It is then used when you have no `~/.config/newcode/AGENTS.md`. A project can't turn this on.

```json
{ "readClaudeMd": true }
```

## Agent Modes

newcode supports two agent modes:

| Mode | Purpose |
| --- | --- |
| `build` | Allows the agent to inspect, edit, delete, and run commands in the workspace. |
| `plan` | Read-only investigation mode for analysis and recommendations. |

The CLI sends the selected mode with each chat request, and the server enforces the allowed tool set for that mode.

## Slash Commands

The CLI includes slash commands for common actions:

| Command | Description |
| --- | --- |
| `/login` | Start Clerk OAuth login. |
| `/logout` | Revoke tokens and clear local auth state. |
| `/new` | Start a new session. |
| `/undo` | Put back the files the agent changed in its last turn. |
| `/redo` | Take back the last `/undo`, until your next message. |
| `/revert` | Undo the file changes of a message's turn and every later one. |
| `/diff` | Show what the last turn changed. |
| `/permissions` | See and take back what you allowed. |
| `/compact` | Summarize older history to free up context. |
| `/budget` | Cap the session's credits: `/budget 50`, or `/budget off`. |
| `/sessions` | Browse previous sessions. |
| `/model` | Open the model picker. |
| `/theme` | Open the theme picker. |
| `/upgrade` | Open Polar checkout. |
| `/usage` | Show your credits and where the last week's went. |
| `/exit` | Quit the CLI. |

## License

This repository does not currently declare a license.
