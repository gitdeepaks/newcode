# newcode

A coding agent for your terminal. It reads and edits your project, runs commands and checks its own work, and you can undo its file changes.

You describe a change in plain words. The agent finds the code, makes the change and tells you what it did.

The tools run on your machine. The models are called through the newcode server, which also stores your sessions and counts credits. **What you write, and what the agent reads and the output of its commands, is sent to that server and to the model provider** (Anthropic or OpenAI). Session titles and suggested prompts always come from an OpenAI model, so parts of a conversation with Claude go to OpenAI too.

newcode is young. Read [Limits](#limits) before you rely on it.

## Why Use It

- **Undo for every turn.** `/undo`, `/redo` and `/diff` cover the agent's file changes, also those its shell commands made, with or without a git repository.
- **Checked before it says done.** After a turn that changed files, newcode runs the project's own lint, typecheck and tests, and sends failures back to the agent.
- **Type errors at once.** An edit to TypeScript or JavaScript comes back to the agent with the file's type errors.
- **Asks before it destroys.** Commands that delete, discard or reach outside the project need your yes. On macOS they also run in a sandbox.
- **Subagents for wide searches.** The agent can send helpers to search the project, up to three at once. Only their reports come back, so the conversation stays small.
- **Your own agents and slash commands.** A Markdown file becomes an agent, a subagent or a command. A project can bring them too, and newcode asks you before it uses one.
- **Live output.** You see commands as they run, can stop them with Esc, and can leave a dev server running in the background.
- **Costs you can see.** Context, tokens and credits are on screen, and `/budget` caps a session.

## Install

You need macOS (Apple silicon or Intel) or Linux (x64), git for `/undo`, and [Bun](https://bun.sh) 1.3.3 or newer. Bun 1.5 or newer is recommended: type errors after edits need it, and before 1.3.14 newcode can't start without your other environment variables.

```bash
curl -fsSL https://bun.sh/install | bash
```

Then install the latest release:

```bash
curl -fsSL https://github.com/gitdeepaks/newcode/releases/latest/download/install.sh | sh
```

It goes into `~/.newcode`, with the `newcode` command in `~/.local/bin`. If your shell can't find it, add that folder to your `PATH`. For zsh:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

**To upgrade, run the install command again.** newcode doesn't tell you about new versions yet, so compare `newcode --version` with the [releases](https://github.com/gitdeepaks/newcode/releases). `v0.5.0` fixes a security problem in `v0.2.0` to `v0.4.0`, and `v0.7.4` is a security release for all versions before it.

To install a specific release:

```bash
curl -fsSL https://github.com/gitdeepaks/newcode/releases/download/v0.9.2/install.sh | NEWCODE_VERSION=v0.9.2 sh
```

## Getting Started

Start newcode in your project:

```bash
cd my-project
newcode
```

1. Type `/login`. Your browser opens, and you sign in there. Over SSH, open the address that `/login` shows in any browser, and paste the address that it ended on.
2. Type `/usage` to see your credits. If you have none, `/upgrade` opens the checkout. See [Credits](#credits).

### A first example

1. Press Tab for Plan mode, which can't change files, and ask about your project:

   ```text
   Where do we read the settings, and which ones have no default?
   ```

2. Press Tab again for Build mode, and ask for a small change:

   ```text
   Give the port a default of 3000, and add a test for it.
   ```

   The agent edits the files. Then newcode asks if it may run your project's checks.
3. Type `/diff` to see what changed. If you don't want it, type `/undo`.

`/init` writes an `AGENTS.md` that tells the agent how your project works.

### Keys

| Key | What it does |
| --- | --- |
| Tab | Choose who works with you: Build, Plan, then your own agents and the project's. |
| Esc | Stop the reply, the running command or the checks. When nothing runs, close the `@` or `/` menu; without one, go back to the home screen. With text in the prompt, it stays where it is. |
| Enter | Send the message. While a reply runs, it waits for the end of that reply. |
| `@` | Mention a file, or a subagent of yours or the project's to have it started. |
| Shift+Enter | Start a new line. |
| Ctrl+O | Show long diffs in full. |
| Ctrl+C | Clear the prompt. When it is empty, quit. |

### Modes

| Mode | Purpose |
| --- | --- |
| Build | The agent can read, edit and delete files, run commands, commit and push. |
| Plan | Read-only: the agent investigates and recommends. |

The server gives the agent only the tools of the selected mode.

Tab steps through the modes, then your own agents and the project's. `/agents` lists them all.

### Your Own Agents

A Markdown file in `~/.config/newcode/agents/` becomes an agent with the file's name. This one is `reviewer`, in `reviewer.md`:

```markdown
---
description: Reviews the current changes for bugs. Changes nothing.
tools: [read_file, grep, glob, git_status, git_diff]
model: claude-haiku-5-5
---
You review changes. Look for bugs first, then for missing tests.
Name the file and line of each.
```

Press Tab until the status line says `reviewer`, and write to it. Only `description` and the text are required:

| Field | Meaning | Left out |
| --- | --- | --- |
| `tools` | The only tools it has. | Plan mode's, so it changes nothing. |
| `model` | The model it uses. | The one you selected. |
| `permission.edit` | The only paths that its file tools may change, such as `["docs/**"]`. | No extra limit. |
| `permission.bash` | The only commands it may run, such as `["git log *"]`. | No extra limit. |
| `use` | `main`, `subagent` or `all`. A subagent is started by another agent: see [Subagents](#subagents). | `all`. |

- **A file can only take away.** newcode still asks where it would ask in Build, and its sandbox and checks work as before. Subagents have the limits of the agent that starts them.
- **`permission.edit` doesn't hold for `bash`.** A command can change files too. Leave `bash` out of an agent that must not.
- What you type while it works is for the agent you see in the status line. A change of the file counts from your next message.
- If its file is gone or can't be read, a mode takes its place and newcode says so: Plan if it had only Plan's tools, else Build.
- Your `agents` folder has to be in `~/.config/newcode` itself. If it is a link to another place, newcode says so and doesn't use its files. Your `commands` folder may be such a link.
- A slash command from a file can select an agent first, with `agent: reviewer` between its `---` lines.

**A project can bring agents too**, in `.newcode/agents/`. As for a project's commands (below), newcode shows you the whole file and asks at your first message to it, and again when the file changes. Until you say yes, nothing of it is sent. Its `model` counts only if it is from the same provider as yours and costs no more; else yours is used, and the status line says so.

### Slash Commands

| Command | Description |
| --- | --- |
| `/init` | Write an `AGENTS.md` for this project. |
| `/agents` | Choose who works with you, and see why an agent file can't be used. |
| `/subagents` | Open the session of a subagent that has finished, to read what it did. |
| `/undo` | Put back the files the agent changed in its last turn. |
| `/redo` | Take back the last `/undo`, until your next message. |
| `/revert` | Undo the file changes of a message's turn and every later one. |
| `/diff` | Show what the last turn changed. |
| `/permissions` | See and take back what you allowed. |
| `/new` | Start a new session. |
| `/sessions` | Browse previous sessions: ctrl+r renames one, ctrl+d twice deletes it. |
| `/rename` | Rename this session: `/rename Login fix`. |
| `/fork` | Copy this session, up to a message you pick, into a new one. |
| `/export` | Save this session as Markdown in the project folder, or `/export json`. |
| `/compact` | Summarize older history to free up context. |
| `/model` | Pick a model. |
| `/theme` | Pick a theme. |
| `/budget` | Cap the session's credits: `/budget 50`, or `/budget off`. |
| `/usage` | Show your credits and where the last week's went. |
| `/upgrade` | Buy credits. |
| `/login`, `/logout` | Sign in or out. |
| `/help` | Show the commands and keys. |
| `/exit` | Quit. |

### Your Own Commands

A Markdown file in `~/.config/newcode/commands/` becomes a slash command with the file's name. This one is `/explain`, in `explain.md`:

```markdown
---
description: Explain a part of the project
---
Explain $ARGUMENTS to someone new to the project.
Use the words from @GLOSSARY.md.
```

`/explain the billing` then sends that text to the agent, filled in. You see the message as it was sent. A new or changed file is in the `/` menu within a second.

- **`$ARGUMENTS`** is all you typed after the name. Without it in the file, what you typed goes at the end.
- **`@path`** puts in a text file of your project, by its path from the project folder. The name needs a `.` or a `/` in it.
- What you type and what is in those files stays plain text: an `@path` in it includes nothing.
- newcode doesn't include `.env` files, keys, anything in `.git`, files outside the project (also through a link), or files over 24,000 characters. It says so, sends nothing, and keeps what you typed.
- For these characters as plain text, write `\@`, `\$` or `\!`.
- The `commands` folder can be a link, for example to your dotfiles. A single file in it that links to somewhere else isn't used, and newcode says so.
- **`` !`command` ``** runs a command and puts in what it prints. `/review` could start with ``Review this diff: !`git diff` ``.
  - It runs as one of the agent's would: newcode asks about the same commands, it is in the sandbox, it has 60 seconds, and `/undo` takes back what it changed. Commands run one after the other, once all files are read.
  - One that fails doesn't stop the rest: the agent gets its output and its exit code. If you say no, press Esc, or it takes too long, nothing is sent and you get back what you typed.
  - `$ARGUMENTS` can't be in one, so nothing you type or paste can run. Write "Read issue $ARGUMENTS with gh" instead, and let the agent run it.
  - In plan mode, which has no `bash`, such a command isn't sent.

**A project can bring commands too**, in `.newcode/commands/`. They can come from a stranger, so newcode asks before you use one for the first time:

- The question shows the whole file, and lists the commands it runs. Your yes to the file isn't a yes to them: newcode still asks where it would ask the agent. Characters that a terminal hides are spelled out, such as `\u{200b}`. Until you say yes, newcode sends nothing of the file: not its name, its description or its text.
- "Always" holds for that text in this project, and is saved in your own `config.json`. When the file changes, newcode asks again. `/permissions` takes a yes back.
- Your yes doesn't cover the files that an `@path` includes: they are read each time.
- With `--yolo` newcode doesn't ask, so it refuses a project's command that you haven't said yes to.
- A file that is a link out of the project isn't used.
- A project's file is still a file: the agent can read it with its tools, as it can any other in the project.

A name always means the same: newcode's own command, then yours, then the project's. A file whose name is taken isn't used.

**The agent has to ask before it changes a command or agent file**, in the project or in the folder that yours link to, and `--yolo` refuses it. A script or `git switch` can still change a project's; then you are asked again before you use it. Yours are closed to scripts in the sandbox. Without the sandbox they aren't.

A file name has only `a-z`, `0-9` and `-`, and can't be that of a built-in command. A file that can't be used is listed at the end of the `/` menu with the reason; the others still work.

### Models

| Provider | Models |
| --- | --- |
| Anthropic | Claude Opus 5.5, Claude Sonnet 5.5, Claude Haiku 5.5 |
| OpenAI | GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.1 Terra, GPT-6 Luna |

## Subagents

A subagent works on one piece of the task in a session of its own, and only its report goes back to the main agent. The agent decides when to use one. You can also ask for it.

| Subagent | What it does |
| --- | --- |
| `explore` | Searches and reads, and can't change anything. Up to three run at the same time, on the cheapest model of your provider. |
| `general` | Does a separate piece of work, edits included, on the model you picked. It runs alone, and only in Build mode. |

Your own agent files, and a project's, can be subagents too, unless they say `use: main`. Write `@reviewer` in a message to have one started; the `@` menu lists them before the files. It has the tools and limits of its file, and runs alone. It can't change files or run commands that the agent which starts it can't, so from Plan only those that read are started. The agent can also choose one by itself, by its description. It knows only of your own and of those you said yes to, 20 at most.

Each one has a card that shows what it is doing. When the turn is over, `/subagents` opens its session to read. Esc stops the subagents along with the turn.

`general` asks for the same permissions as the main agent, and `/undo` covers its changes too. What subagents use is part of the turn's credits.

In a test on this repository, one wide search added about 30,200 tokens to the conversation without subagents, and 4,088 with two explores. That was one run of each, not a benchmark. Some line numbers in the answers were wrong; since `v0.7.1` the agent gets them with every line it reads. The design is in `docs/adr/0002-subagents-as-child-sessions.md`.

## Commands and Checks

### Commands

A running command shows its last lines. Esc stops it along with everything it started, and the agent gets the output so far. The agent can also leave a command running, such as a dev server, and read its output later. Quitting newcode stops those too; after a crash, the next start does.

Of long output the agent gets the start and the end, and a temporary file with all of it.

### Checks

When a turn changed files, newcode runs the project's own lint, typecheck and test commands, and shows the result under the reply:

```text
✓ Checked: bun run typecheck passed · bun run test: 12 passed. No lint command found.
```

A failure goes back to the agent, which gets two more tries. The commands come from `package.json` scripts, `Makefile` targets, Cargo, Go and pytest.

They are the project's own code, so newcode asks before the first time in each project, and again when one of the commands changes. Esc skips them. The reasons and limits are in `docs/adr/0015-check-a-turn-before-calling-it-done.md`.

### Type errors after edits

With Bun 1.5 or newer, each edit to a TypeScript or JavaScript file tells the agent that file's type errors. On an older Bun this works only on macOS with the sandbox on, if the project has `typescript-language-server` and you allowed its checks. See `docs/adr/0019-type-check-edits-with-bun-check-first.md`.

## Undoing Changes

`/undo` puts back every file the agent changed in its last turn, including what its shell commands changed. Run it again to go back another turn, up to seven days. Files you changed since are left alone.

`/redo` takes back the last undo, until you send your next message. To go back several turns at once, click one of your messages, or pick it with `/revert`: its turn and every later one are undone in one step, and `/redo` takes all of them back. The conversation stays as it was; the agent is told which files were put back.

`/diff` shows what the last turn changed, file by file. From a message, press `d` to see what its turn changed.

**It restores files only.** Commits, installs and migrations the agent ran are not undone. It needs git installed, but works in folders that aren't git repositories. What a background command writes after the agent has moved on isn't covered either.

The snapshots are in `~/.local/share/newcode/checkpoints`, take up to about 1 GB, and never leave your machine. They include small ignored files such as `.env`, so only your user can read the folder. Deleting it is safe. The limits and reasons are in `docs/adr/0014-undo-a-turn-from-shadow-git-snapshots.md`.

## Permissions

newcode asks before the agent runs a command that deletes files, discards work or reaches outside the project, such as `rm`, `git push`, `git reset --hard` or `npm publish`. You can allow it once, for the session or for the project, or say no and tell the agent what to do instead. File edits in the project run without a question, since `/undo` puts them back. The agent must have read a file before it can change it, and again if the file changed since, so it can't overwrite what you just saved.

newcode also asks before the model gets a file that may hold secrets: `.env` files, keys and certificates, but not templates such as `.env.example`. The question names the file and says that its content will be sent to the model provider. Changing such a file asks too, since that shows it. Searches and diffs skip these files and say so. With `--yolo` nobody can be asked, so they aren't read unless you wrote a rule that allows it.

That covers newcode's own file tools. What a command prints goes to the model as well, so newcode also asks:

- before a git command that prints files from history, such as `git log -p`, if git tracks such a file or ever did
- without the sandbox (below), before a command that prints or searches such a file, such as `cat .env` or `grep -r KEY .`

**Without the sandbox, a script can still read all of your files**, `.env` and `~/.ssh` included: your tests, a build, or a program the agent wrote. newcode asks before it runs one, but can't tell what it reads, and with `--yolo` it doesn't ask. Files are known by their names only, so a password in `config.ts`, or a copy of `.env` with another name, isn't noticed. To be sure, keep secrets out of git and out of the project's folder.

**The questions aren't a sandbox.** They know common commands, and a harmful one that they don't know will run. So will the project's own scripts and tests.

### The sandbox

On macOS, the agent's commands and the Checks run in a sandbox that the system enforces, also for the project's own scripts and tests. They can write only to the project, the temporary folders and newcode's cache. They can't read `.env` files and keys, unless git has them exactly like that, and can't read logins in your home folder such as `~/.ssh`, `~/.aws` and `~/.kube`, nor your shell's history, can't reach Docker, ssh-agent or `tmux` through their sockets, and can't start or steer other apps. The network is open. Bun is told not to load `.env`; a test that needs a value from it gets it through `passEnv`.

To hold on to these files wherever a command moves them, newcode sets the sticky bit on them: a `T` in `ls -l`, which changes nothing else. `chmod -t .env` takes it off.

newcode limits what commands can reach, but no limit is perfect: use it only in projects that you trust.

When the sandbox stops something the task needs, the agent asks you to run that command outside it. The agent commits and pushes with tools of their own, `git_commit` and `git_push`, which run git outside the sandbox, so signed commits and SSH remotes work, and run the project's hooks inside it. They never amend or force, and a push is asked about as before. A fetch over SSH has to ask to leave.

It is on by default, and `--yolo` keeps it. Only `"sandbox": false` in `~/.config/newcode/config.json` turns it off. Without a sandbox (on Linux, or turned off), every session starts with a warning, and newcode asks before any command that isn't known to only read, and before git runs outside the project's root. With or without one, it asks once before git starts a program that the project's own git settings name, such as a filter of `git-crypt`, outside the sandbox. The design is in `docs/adr/0017-hold-commands-in-an-os-sandbox.md`.

- `/permissions` shows what you allowed and takes it back.
- `newcode --yolo` never asks. A few things are refused even then, such as `sudo`, deleting your home folder, sending `.env` to the model or changing a command or agent file, and no command leaves the sandbox.
- newcode passes on only common environment variables to commands, such as `PATH` and `HOME`. When a command seems to fail for lack of one, newcode says which and how to share it: add its name to `passEnv` in `~/.config/newcode/config.json`. Then start newcode again: it starts without your other variables, since any program of yours can read what another was started with.

Your own rules go in `~/.config/newcode/config.json`. The last rule that matches wins, except that for `read_file` a `deny` always does. `read_file` stands for every tool that shows a file's content, and searches leave out what it denies. newcode never reads permissions from a project's files.

```json
{
  "permissions": [
    { "effect": "allow", "tool": "bash", "match": "git push" },
    { "effect": "ask", "tool": "edit_file", "match": "**/*.sql" },
    { "effect": "deny", "tool": "bash", "match": "docker *" },
    { "effect": "deny", "tool": "read_file", "match": "**/.env*" }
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

## Configuration

Your settings are in `~/.config/newcode/config.json`, or under `$XDG_CONFIG_HOME` if you set it. newcode never reads them from a project.

| Setting | Purpose |
| --- | --- |
| `permissions` | Your own rules for commands and file edits. See [Permissions](#permissions). |
| `passEnv` | Names of environment variables that commands may see. |
| `sandbox` | `false` turns the macOS sandbox off. |
| `readClaudeMd` | `true` lets newcode read `~/.claude/CLAUDE.md`. See [Instruction Files](#instruction-files). |

The model, the theme and your answers for each project are saved there too.

## Credits

You pay with credits, sold in packs of 1,000 for $20. **The checkout is in test mode today**: it takes test cards, and no real money.

A turn costs twice what its model calls cost the provider (a 50% margin, `TARGET_GROSS_MARGIN` in `packages/ai/src/models.ts`), at $0.02 a credit, rounded up to whole credits and charged once when the turn ends. A turn the model never answers costs nothing. The balance limits how long a reply can get, so a turn can start with a few credits; the CLI warns when that limit applies, and says so if it cuts a reply off.

`/budget 50` caps a session at 50 credits, and `/usage` shows the last week's credits by model and session. The reasoning is in `docs/adr/0005-charge-measured-cost-once-per-turn.md`.

## Limits

- **The sandbox is macOS only.** On Linux, newcode asks before any command that isn't known to only read.
- **Linux is hardly tried.** The tests run on it, and each release is started there once, but we haven't used it there by hand. There is no build for Linux on ARM or for Windows.
- **Subagents are new.** Their limits, such as 10 in a turn, are estimates. On GPT-6 Luna, three explores ran at the same time and all finished, in one run (136 seconds, 6 credits). A `general` run to its end hasn't been tested with a real model.
- **Sleep breaks a turn's connections.** If your computer goes to sleep during a turn, subagents end with "failed: The request to the server failed", and the main agent goes on without their reports, which can take longer and cost more. A reply of the main agent stops with an error; send another message to go on. On macOS, newcode keeps the computer awake while a turn runs, also while it waits for your answer to a question, but closing the lid can still put it to sleep. On Linux, keep it awake yourself during long turns.
- **Secret files are known by their names only**, such as `.env` and `*.key`. See [Permissions](#permissions).
- **Permission questions know common commands only.** Read [Permissions](#permissions) before you use `--yolo`.
- **`/undo` restores files only**, not commits, installs or migrations.
- **Payments are in test mode.** Credits you buy today may not carry over when that changes.

# Development

newcode is a Bun workspace:

| Path | What it is |
| --- | --- |
| `apps/cli` | The terminal app: OpenTUI and React 19. Runs the agent's tools. |
| `apps/server` | The API: Hono on Bun. Checks sign-in and credits, calls the models, streams replies and stores sessions. |
| `packages/ai` | `newcode-ai`: models, modes, prompts and tools, built on AI SDK 7. `newcode-ai/server` holds the providers and the agent, `newcode-ai/client` runs the tools. |
| `packages/db` | Prisma 7 on PostgreSQL. |
| `packages/payments` | Credits, checkout and usage through Polar. |
| `packages/shared` | Types and helpers used by the others. |
| `evals` | Measures how often the agent solves real tasks. See `evals/README.md`. |

`AGENTS.md` has the conventions, `GLOSSARY.md` the terms, and `docs/adr/` the decisions and their reasons.

## Requirements

- Bun 1.5 or newer.
- PostgreSQL.
- A Clerk application set up for OAuth with Authorization Code and PKCE.
- An Anthropic or OpenAI API key, for the models you use.
- A Polar workspace with a product and a credits meter, for billing. Use its sandbox locally (`POLAR_SERVER=sandbox`).

## Setup

Copy the example settings and fill them in. Keep secrets in `.env`, and don't commit it:

```bash
cp .env.example .env
```

Then install the dependencies. This also generates the Prisma client, which fails if `DATABASE_URL` is empty in `.env`:

```bash
bun install
```

Create the tables:

```bash
bun run db:deploy
```

This applies the migrations in `packages/db/prisma/migrations`. If your database was created with `db:push` before migrations existed, mark the first one as applied once, then deploy:

```bash
(cd packages/db && bunx --bun prisma migrate resolve --applied 0_init)
bun run db:deploy
```

Start the server in one terminal, and the CLI in another:

```bash
bun run dev:server
bun run dev:cli
```

The server listens on `http://localhost:3000`, and the CLI looks for it there.

## Environment

The variables in `.env.example`:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. |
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

Optional:

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port. Defaults to `3000`. |
| `SERVER_URL` | CLI API base URL. Defaults to `http://localhost:3000`. |
| `APP_URL` | The server's public address, where the browser returns after a checkout. On Railway it defaults to the service's public domain, and with `bun run dev:server` to `http://localhost:3000`. Elsewhere it has to be set, or `/upgrade` fails. |
| `XDG_CONFIG_HOME` | Where the CLI keeps its settings and sign-in, instead of `~/.config`. |
| `XDG_DATA_HOME` | Where the CLI keeps the `/undo` snapshots, instead of `~/.local/share`. |

### Sign-in

The CLI uses Clerk OAuth with PKCE. The default redirect URI is:

```text
http://127.0.0.1:8976/oauth/callback
```

Configure the same redirect URI in Clerk and in `.env`. When you run `/login` in the CLI, newcode opens the system browser, receives the callback on localhost, exchanges the code for tokens, and stores local credentials in the CLI config directory.

## Scripts

| Command | What it does |
| --- | --- |
| `bun run verify` | Typecheck, lint, tests and both builds, as CI does. Run it before a PR. |
| `bun run check` | Typecheck every app and package. |
| `bun run lint`, `bun run format` | Check with Biome, or fix. |
| `bun run test` | Run all tests. For one file: `bun test <path>`. |
| `bun run build:server`, `bun run build:cli` | Build an app. |
| `bun run db:generate` | Generate the Prisma client, after a schema change. |
| `bun run db:deploy` | Apply the migrations. |
| `bun run db:studio` | Browse the database. |
| `bun run eval` | Run the evals. They call real models and cost money. |

## Build and Link the CLI

Build the CLI bundle from the repository root:

```bash
bun run build:cli
```

The package binary points to `apps/cli/bin/newcode`, which imports the built output from `apps/cli/dist`. After building, link the CLI package globally with Bun:

```bash
bun link --cwd apps/cli
```

Then `newcode` starts your build in any folder. It says "development build" to `newcode --version`; only a release has a version. Build again after a change. To remove the link:

```bash
bun unlink --cwd apps/cli
```

## Publishing a CLI Release

The simplest release path is the manual GitHub Actions workflow in `.github/workflows/release-cli.yml`.

To publish a release:

1. Write the release notes in `docs/releases/<tag>.md`.
2. If there are new migrations, first create a restore point: a Neon branch of the production database. Set auto-delete to **Never**, or Neon deletes it after 1 day. Then apply the migrations with `bun run db:deploy`. This comes before the merge, because a merge to `master` deploys the server and nothing runs its migrations.
3. Merge everything to `master`, wait for CI, and check that the server runs that commit. An older server can reject what a newer CLI sends.
4. On GitHub, go to **Actions** > **Release CLI** > **Run workflow**, with the branch `master`.
5. Fill in:
   - the tag, like `v0.7.0`. `newcode --version` shows it
   - the deployed API URL, like `https://api.example.com`
   - the Clerk Frontend API URL (`CLERK_FRONTEND_API`) and OAuth client id (`CLERK_OAUTH_CLIENT_ID`) of the instance that the deployed server uses. They end up in the CLI, so they aren't secrets. Never enter the Clerk secret key.
   - the redirect URI, which is right as it is unless you changed it in Clerk
6. Run the workflow. Each build starts the packaged CLI, and checks its version, before it is uploaded.

The workflow builds and publishes these release assets:

```text
install.sh
newcode-darwin-arm64.tar.gz
newcode-darwin-x64.tar.gz
newcode-linux-x64.tar.gz
```

Each archive has a `.sha256` file beside it. The installer compares the download with it, and installs nothing if they differ or if it is missing.

If you want to build a single release tarball locally instead, run this from the repository root:

```bash
RELEASE_TAG=<tag> SERVER_URL=<deployed-api-url> CLERK_FRONTEND_API=<url> CLERK_OAUTH_CLIENT_ID=<id> bun run package:cli-release
```

This writes a platform-specific artifact to `release/`, for example:

```bash
release/newcode-darwin-arm64.tar.gz
```

Upload that artifact, its `.sha256` file and `scripts/install.sh` to a GitHub Release for this repository.

The server's address is built into the CLI, from `SERVER_URL`.

## License

This repository does not currently declare a license.
