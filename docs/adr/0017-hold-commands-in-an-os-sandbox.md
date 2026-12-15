# Commands run in an OS sandbox that holds their writes to the project

**Decided 2026-12-15. Not built yet.**

`bash` and Checks run inside a sandbox that the operating system enforces: `sandbox-exec` on macOS, bubblewrap (`bwrap`) on Linux. A command can write only to the Workspace, the temporary folders and a cache of newcode's own. It can't read the user's keys, nor `.env` files and other secrets, also not those in the Workspace. This holds for everything the command starts. It is on by default.

The permission checks (ADR-0016) can't do that. They read the command, and `bun test` says nothing about what the tests do. Four reviews found serious ways past them, and there will be more. With a sandbox, a command that gets past the checks still can't delete the home folder or send away the project's keys.

## What it stops, and what it doesn't

| | Permission checks | Sandbox |
| --- | --- | --- |
| `rm -rf ~/x` | asks | stopped |
| the same in a test file or a `postinstall` script | **runs** | stopped |
| reading `~/.ssh` or the project's `.env` from a script | **runs** | stopped |
| starting another app, or steering one with AppleScript | **runs** | stopped |
| `rm -rf src` in the project | asks | **runs** |
| a force push | asks | **runs**, since the network is open |
| editing a file that the user runs later, such as `.husky/pre-commit` | **runs** | **runs** |

So both stay. The checks guard the project and what is published, and the sandbox guards the rest of the machine and the secrets. `/undo` covers the project's files.

**It isn't a virtual machine.** A hole in the system, or in our profile, is a way out. The file tools and the CLI's own git commands run outside it, as they do now. So the model can still read `.env` with `read_file`; that goes to the model, not to a script.

## Considered Options

| | Holds programs | Works with the user's own tools | Needs |
| --- | --- | --- | --- |
| Only the checks (before) | no | yes | nothing |
| **The system's own sandbox (chosen)** | yes | yes | `bwrap` on Linux |
| Docker | yes | no: Linux on a Mac, and a second install of everything | Docker running |
| A virtual machine | yes, best | no | disk space and time to start |

Codex uses `sandbox-exec` and bubblewrap too, and Claude Code has a sandbox for its shell commands. Apple marks `sandbox-exec` as deprecated and doesn't document its language. But Chrome relies on the same mechanism, and it works on macOS 27.2. If Apple removes it, newcode does what it does on a system without a sandbox.

## Decisions

**The network is open in the first version.** Closing it would ask about a quarter of all commands (below), and a question that comes that often is answered without reading. What a script could send away is limited by what it can read, so the secrets are closed instead. Version 2 lets only allowed sites through, with a proxy.

**Writes are closed, with a few folders open:** the Workspace, `$TMPDIR` and `/tmp`, and newcode's cache. The user's own caches stay closed, since a command could leave a changed package there for another project. Package managers are pointed at newcode's cache with `BUN_INSTALL_CACHE_DIR`, `XDG_CACHE_HOME` and `npm_config_cache`.

**Reads are open, except secrets:**

- in every folder, the Workspace included: `.env*`, `*.pem`, `*.key`, `*.p12` and `*.pfx`;
- in the home folder: `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.netrc`, `~/.pgpass`, and newcode's own config and Checkpoints.

Closing everything else would break toolchains in ways that are hard to explain. The price: a command can read other projects' code.

**Bun is told not to load `.env`** (`BUN_OPTIONS=--no-env-file`). Otherwise every `bun` command in a folder with a `.env` fails, since Bun reads it before anything else. A test that needs a value from `.env` gets it through `passEnv` instead, and the hint for a missing variable says so.

**In `.git`, the hooks, `config` and the folder's own name are closed.** Hooks and `config` can make git run something later, outside the sandbox. Without the name, a command renames `.git`, makes a new one and puts a hook in it. On Linux `.git` becomes a mount point of its own, which can't be renamed; on macOS the profile forbids it. The price: `git remote add` fails, and a new branch isn't linked to its remote.

**Other apps are out of reach.** On macOS, `osascript` and `open` can't be started, and Launch Services can't be reached, so a command can't start an app that would run outside the sandbox. Local sockets are closed too, so a command can't hand its work to a program that is already running, such as `tmux` or Docker. On macOS the profile closes them, except the one that looks up names. On Linux the sandbox gets a `/tmp` of its own and doesn't see `/run`, which hides the usual ones; sockets without a file need a filter on system calls (seccomp), as Codex has. `localhost` stays open, for test servers.

**What the sandbox stops can be asked for.** The model can run a command again outside the sandbox, with a reason, and that **always** asks the user. Commands that ADR-0016 already asks about because they reach outside, such as `git push`, run outside after a yes, so there is one question and not two. A yes to `rm -rf dist` doesn't open the sandbox, since it doesn't need to.

**The model is told that the sandbox stopped it.** The system only says "Operation not permitted", and a model would look for a bug in the project.

**On by default; turned off only by its own setting**, `"sandbox": false` in the user's `config.json`. `--yolo` keeps it: it means "don't ask", not "don't protect", and asking to leave the sandbox is then answered with no. Nothing in a repository can turn it off or open a folder.

**Without a sandbox, newcode says so and asks more.** On Windows, on Linux without `bwrap`, on Ubuntu 24.04 until an administrator allows what `bwrap` needs, or with the setting off:

- every Session starts with a warning that commands aren't held, and why;
- the CLI asks before every command that isn't known to only read, not only before destructive ones. ADR-0016 measured that as about 0.65 questions per eval run, against 0.04.

**One module with a small interface:** `createSandbox({ workspace, config })` gives a function that turns a command's arguments into sandboxed ones, or says why there is no sandbox. `bash` and `runCommand` (Checks) go through it, and so do the evals. macOS and Linux are two adapters behind it.

## What we measured

On macOS 27.2, with a trial profile and a clone of this repository:

- **It holds programs, not only commands.** Writes outside failed from bash, through a link, from Python and from Bun.
- **Most work doesn't notice.** The type check of `packages/ai`, Biome, the tests of the CLI, the server and the agent's tools (with local servers and an in-memory Postgres), the CLI build, `git commit`, `stash`, `rebase` and `worktree` all passed. With `.env` closed and Bun told not to load it, the server and CLI tests still passed, 58 of 58.
- **It costs about 8 ms per command:** 12 ms instead of 4 ms.
- **Installs fail on caches in the home folder**, such as `~/.bun` and `~/.cache/prisma`. With newcode's own cache, `bun install` and `npx` worked.
- **About a quarter of real commands need the network:** 563 of 2,271 from sessions on this repository, mostly `gh`, git and installs.

We also looked for ways out, with harmless files:

- **Through a program that is already running.** With local sockets open, a command told a `tmux` server outside to write a file for it. With them closed it failed.
- **Through a git hook.** Protecting `.git/hooks` isn't enough: `mv .git x`, add a hook, `mv x .git` worked. With the folder's name protected too, it failed.
- **Through another app.** `open` started Calculator from inside the sandbox, which would also start a script outside it. Closing Launch Services (`com.apple.lsd.*`) stopped it; closing other services reported an error but started the app anyway. `osascript` and `open` fail at once when they can't be started. Closing the Apple Events service alone stopped nothing.
- **Through `launchd`.** A job sent from inside never ran, even with the simplest profile.

On Linux, with bubblewrap 0.6 and 0.9 on GitHub's Ubuntu 22.04 and 24.04 runners:

- **Ubuntu 24.04 refuses `bwrap` until an administrator allows it** ("setting up uid map: Permission denied"). 22.04 runs it.
- **The same things are held:** writes outside, also from Python and through a link, `~/.ssh`, `.env` and `.env.example`, git hooks and `.git/config`.
- **Renaming `.git` works by default,** and a new `.git` with a hook in it is planted. With `.git` as a mount point, `mv` fails and git still works.
- **Sockets are the weak spot.** Docker's socket, a `tmux` server and the system D-Bus were all reachable. A `/tmp` of its own and a hidden `/run` closed those three. A program outside listening on a socket without a file was still reachable.
- **It costs 2 to 6 ms per command.**
- **This project, inside:** install, type check, lint and the CLI build passed on both. The tests passed on 22.04, 912 of 912. On 24.04 the in-memory Postgres failed to start inside the sandbox ("window.location"), which isn't explained yet; the other failure was an old timing test that has since been fixed.

## To find out before building

- On Linux: a seccomp filter for sockets without a file, and why the in-memory Postgres fails inside the sandbox on Ubuntu 24.04.
- Whether a program that sends Apple Events by itself, not through `osascript`, is stopped too. Our test target answered without one.
- Whether `~/.npmrc` can stay readable: installs from a private registry need it, and it holds a token. Claude Code leaves it readable for that reason.
- What breaks with other tools: Xcode, Gradle, Docker Compose, pnpm's shared store, and commits signed with a key in `~/.ssh` or by an agent.
- The evals on Haiku 5.5 with the sandbox on: whether all 36 still pass, and how often the model asks to leave it.

## Consequences

- A hook in the Workspace, such as `.husky/pre-push`, runs outside the sandbox when the user says yes to `git push`. The question should say so if that file changed in the Session.
- A project whose tests read secrets from `.env` needs them in `passEnv`. The hint names them.
- Global installs, and tools that keep their state in the home folder, ask first or need a folder in `config.json`.
- The README can then say what is held back, and still that the checks alone aren't a sandbox.
