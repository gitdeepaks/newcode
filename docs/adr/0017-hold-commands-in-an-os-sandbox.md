# Commands run in an OS sandbox that holds their writes to the project

**Proposed 2026-12-14.** Nothing is built. Three choices are still open, see [Open questions](#open-questions).

`bash` and Checks run inside a sandbox that the operating system enforces: `sandbox-exec` on macOS, bubblewrap (`bwrap`) on Linux. A command can write only to the Workspace, the temporary folders and a cache of newcode's own, and can't read the user's keys. This holds for everything the command starts.

The permission checks (ADR-0016) can't do that. They read the command, and `bun test` says nothing about what the tests do. Four reviews found serious ways past them, and there will be more. With a sandbox, a command that gets past the checks still can't delete the home folder.

## What it stops, and what it doesn't

| | Permission checks | Sandbox |
| --- | --- | --- |
| `rm -rf ~/x` | asks | stopped |
| the same in a test file or a `postinstall` script | **runs** | stopped |
| reading `~/.ssh` from a script | **runs** | stopped |
| `rm -rf src` in the project | asks | **runs** |
| a force push | asks | stopped only if the network is closed |
| editing a file that the user runs later, such as `.husky/pre-commit` | **runs** | **runs** |

So both stay. The checks guard the project and what is published, and the sandbox guards the rest of the machine. `/undo` covers the project's files.

**It isn't a virtual machine.** A hole in the system, or in our profile, is a way out. The file tools and the CLI's own git commands run outside it, as they do now.

## Considered Options

| | Holds programs | Works with the user's own tools | Needs |
| --- | --- | --- | --- |
| Only the checks (today) | no | yes | nothing |
| **The system's own sandbox (proposed)** | yes | yes | `bwrap` on Linux |
| Docker | yes | no: Linux on a Mac, and a second install of everything | Docker running |
| A virtual machine | yes, best | no | disk space and time to start |

Codex uses `sandbox-exec` and bubblewrap too, and Claude Code has a sandbox for its shell commands. Apple marks `sandbox-exec` as deprecated and doesn't document its language. But Chrome relies on the same mechanism, and it works on macOS 27.2. If Apple removes it, newcode does what it does on a system without a sandbox.

## What we measured

On macOS 27.2, with a trial profile and a clone of this repository:

- **It holds programs, not only commands.** Writes outside failed from bash, through a link, from Python and from Bun.
- **Most work doesn't notice.** The type check of `packages/ai`, Biome, the tests of the CLI, the server and the agent's tools (with local servers and an in-memory Postgres), the CLI build, `git commit`, `stash`, `rebase` and `worktree` all passed.
- **It costs about 8 ms per command:** 12 ms instead of 4 ms.
- **Installs fail on caches in the home folder**, such as `~/.bun` and `~/.cache/prisma`. With `BUN_INSTALL_CACHE_DIR`, `XDG_CACHE_HOME` and `npm_config_cache` pointing to a folder of newcode's own, `bun install` and `npx` worked.
- **About a quarter of real commands need the network:** 563 of 2,271 from sessions on this repository, mostly `gh`, git and installs.

We also looked for ways out, with harmless files:

- **Through a program that is already running.** With local sockets allowed, a command told a `tmux` server outside the sandbox to write a file for it. Docker's socket should work the same way. With sockets closed it failed.
- **Through a git hook.** Protecting `.git/hooks` isn't enough: `mv .git x`, add a hook, `mv x .git` worked. The `.git` folder itself must not be renamed either.
- **Through `launchd`.** A job sent from inside never ran, even with the simplest profile.
- **Through Apple Events**, which steer other apps. Not settled: our test didn't show whether the profile stops them.

**Not tried: Linux.** What this says about `bwrap` comes from its documentation and from other tools.

## Proposed decisions

**Writes are closed, with a few folders open:** the Workspace, `$TMPDIR` and `/tmp`, and newcode's cache. The user's own caches stay closed, since a command could leave a changed package there for another project.

**Reads are open, with a few folders closed:** `~/.ssh`, `~/.aws`, `~/.gnupg`, the logins of `gh`, npm and Docker, and newcode's own config and Checkpoints. Closing everything else would break toolchains in ways that are hard to explain. The price: a command can read other projects.

**In `.git`, the hooks, `config` and the folder's own name are closed.** Hooks and `config` can make git run something later, outside the sandbox. The price: `git remote add` fails, and a new branch isn't linked to its remote.

**Local sockets are closed**, except the one that looks up names. `localhost` stays open, for test servers.

**What the sandbox stops can be asked for.** The model can run a command again outside the sandbox, with a reason, and that **always** asks the user. Commands that ADR-0016 already asks about because they reach outside, such as `git push`, run outside after a yes, so there is one question and not two. A yes to `rm -rf dist` doesn't open the sandbox, since it doesn't need to.

**The model is told that the sandbox stopped it.** The system only says "Operation not permitted" or "Could not resolve host", and a model would look for a bug in the project.

**`--yolo` keeps the sandbox.** It means "don't ask", not "don't protect". Asking to leave the sandbox is then answered with no.

**Nothing in a repository can open it.** Extra folders come from the user's `config.json`, like permissions.

**One module with a small interface:** `createSandbox({ workspace, config })` gives a function that turns a command's arguments into sandboxed ones, or says why there is no sandbox. `bash` and `runCommand` (Checks) go through it, and so do the evals. macOS and Linux are two adapters behind it.

## Open questions

1. **The network.** It decides how many questions there are.
   - **Open (recommended for the first version).** No new questions. But a script in the project can still send away what it can read: the project with its `.env`, and other projects, though not the closed folders.
   - Closed, and ask. Safest, but a quarter of the commands would ask, and a question that comes that often is answered without reading (ADR-0016).
   - A proxy that lets only allowed sites through, as Codex has. The best in the long run, and the most work. Recommended as the second version.
2. **Systems without a sandbox:** no `bwrap`, Windows, or Ubuntu 24.04, which blocks what `bwrap` needs until an administrator allows it.
   - **Run as today, and say so at the start (recommended).**
   - Refuse to run commands. Safer, but newcode would be of little use there.
3. **On by default?** **Yes (recommended)**, with a switch in `config.json`. Off by default protects only those who already know about it.

## To find out before building

- `bwrap` on Linux: the same list of work, and the same ways out. CI can run it.
- Whether the macOS profile can stop Apple Events.
- Whether the npm, `gh` and Docker logins can stay closed. Installs from a private registry read `~/.npmrc`, and Claude Code leaves these logins readable for that reason.
- What breaks with other tools: Xcode, Gradle, Docker Compose, pnpm's shared store, and commits signed with a key in `~/.ssh` or by an agent.
- The evals on Haiku 5.5 with the sandbox on: whether all 36 still pass, and how often the model asks to leave it.

## Consequences

- A hook in the Workspace, such as `.husky/pre-push`, runs outside the sandbox when the user says yes to `git push`. The question should say so if that file changed in the Session.
- Global installs, and tools that keep their state in the home folder, ask first or need a folder in `config.json`.
- The README can then say what is held back, and still that the checks alone aren't a sandbox.
