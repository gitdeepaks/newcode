# Commands run in an OS sandbox that holds their writes to the project

**Decided 2026-12-15. Built for macOS; Linux is experimental and not built** (see [Linux](#linux)).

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

**It isn't a virtual machine.** A hole in the system, or in our profile, is a way out. The file tools and the CLI's own git commands run outside it, as they do now. They ask before the model gets a file that the sandbox hides (ADR-0016). What was committed stays readable in the sandbox through git, also a `.env`, so git commands that print it are asked about.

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

- in every folder, the Workspace included: `.env*`, but not templates such as `.env.example`, `.env.sample` or `.env.template`, which hold no secrets;
- in the Workspace and the home folder: `*.pem`, `*.key`, `*.p12` and `*.pfx`, but not in `node_modules` or `site-packages`. Elsewhere they are the system's certificates (`/etc/ssl/cert.pem`), and there they are the certificates that packages bring (`certifi`): HTTPS needs both;
- in the home folder: `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.docker/config.json`, `~/.git-credentials`, `~/.netrc`, `~/.pgpass`, the histories of shells and the like (the list is `HOME_SECRETS`), and newcode's own config and Checkpoints;
- the clipboard, on macOS.

A hard link to a secret doesn't get around this: the system refuses to make one.

**A path isn't the file, so secrets in the folders that commands may write to have a mark.** Rules on names alone can be got round by whoever can rename and move things. Before each command newcode looks for these files and sets the sticky bit on them (`sandbox/secret-marks.ts`), which macOS ignores for files, and the profile closes every file that has it. The bit is part of the file, so it stays when the file or a folder with it is moved, swapped or cloned. The rules on names are still there. Some disks, such as exFAT, and Bun before 1.4.0 drop the bit without an error. So newcode looks whether it is there, and where it isn't, no command may move or delete a file with a secret's name.

- A command can overwrite and delete a marked file, so git, clean-ups and `rm -rf dist` work. Everything else about it is closed (`chmod`, flags, owner, ACLs, `touch`), or the mark could be taken off.
- A file that a link called `.env` leads to is marked too, or closed by its path where commands can't write.
- **Where a file might have no mark, names have to stick:** none with a secret's name can be moved, which the system can't tell from deleting, keys in packages are closed, and folders can't be cloned. That is so when a folder can't be read, when the search takes over 5 seconds, when the project is the home folder, for a `.env` that is a pipe, and for what keeps running, such as a dev server: the user can make a new `.env` meanwhile.
- **A file that git has exactly like that is open**, such as a committed `.envrc`: git shows it anyway, and has to read it for `status`, `switch` and `rebase`. newcode compares the content itself. Once changed, it is closed.
- The start of the sandbox is tried with a profile that nothing in the project has a part in, and lists in a profile have a limit: a project can't make it too big to load.
- `/undo` doesn't take the mark for a change, and a file that it puts back has the mark if it had it before.
- **newcode's own tools run outside the sandbox, so they ask for the mark themselves** (added 2027-01-01). `sandbox/secret-files.ts` is the one place that decides whether a file may hold a secret: by its name, by where it is, or by its mark. ADR-0016 says what each tool then does.
- **A file is looked at again once it is open**, since a command that still runs can put another in its place after the question. `grep`, `git_diff` and `git_commit` start other programs, which open the files themselves: they look before and after.
- **Without a sandbox there are no new marks:** on Linux, and with `"sandbox": false`. There only names and places tell, so a secret that got another name is shown and committed like any file. Marks from before the sandbox was turned off still count.

The price: `ls -l` shows a `T` on these files, which stays (`chmod -t` takes it off), and `chmod` and `touch` on them fail in the sandbox. The search takes about 10 ms, 45 ms with 15,000 files, 0.3 s with 200,000. Not covered: a secret that the user makes while a command in the foreground runs.

We first tried to make every name stick, and listed the folders with secrets in the profile. It broke `git merge`, clean-ups and builds, and the list could be got round and made too long.

Closing everything else would break toolchains in ways that are hard to explain. The price: a command can read other projects' code.

**Bun is told not to load `.env`** (`BUN_OPTIONS=--no-env-file`). Otherwise every `bun` command in a folder with a `.env` fails, since Bun reads it before anything else. A test that needs a value from `.env` gets it through `passEnv` instead, and the hint for a missing variable says so.

**In `.git`, the hooks, `config`, `commondir` and the folder's own name are closed.** Hooks and `config` can make git run something later, outside the sandbox. `commondir` names another folder for git to read both in; git only makes one for a worktree. Without the name, a command renames `.git`, makes a new one and puts a hook in it. On Linux `.git` becomes a mount point of its own, which can't be renamed; on macOS the profile forbids it. The price: `git remote add` fails, and a new branch isn't linked to its remote.

**A `.git` file opens only a folder that is git's** (added 2027-01-01). In a worktree or submodule, git's folder is outside the project, and commands may write there. The file that names it can come with a download, and `commondir` in it from an earlier command. So newcode opens it only if it has what a git folder has, and for a worktree, only if it lies in `worktrees` of the other. Otherwise git in the sandbox can't write to it. Not covered: a file that names another real repository, whose branches and files in `.git` commands could then change, but not its hooks and settings.

**What newcode writes outside the sandbox never goes through a link** (added 2027-01-01). A command can put a link where newcode, or git that it runs outside, writes next.

- newcode removes what is there and makes a new file, or stops (`tools/fresh-file.ts`): the commit message, which hooks may still change, the input of a pre-push hook, and `/export`.
- Git itself writes through links in its index, refs and logs, and a log has the commit message in it. `git_commit` and `git_push` look at the files that git is about to write, and stop at one that leads elsewhere (`git/redirected-files.ts`).
- Not covered: a command that still runs and puts the link there between that look and git.

**Other apps are out of reach.** On macOS, `osascript`, `open`, `automator` and `shortcuts` can't be started, Launch Services can't be reached, so a command can't start an app that would run outside the sandbox, and no Apple Event can be sent, also not by a program that calls the system directly. Local sockets are closed too, so a command can't hand its work to a program that is already running, such as `tmux` or Docker. On macOS the profile closes them, except the one that looks up names. On Linux the sandbox gets a `/tmp` of its own and doesn't see `/run`, which hides the usual ones; sockets without a file need a filter on system calls (seccomp), as Codex has. `localhost` stays open, for test servers.

**What the sandbox stops can be asked for.** The model can run a command again outside the sandbox, with a reason (`outsideSandbox`), and that **always** asks the user, without "always". Commands that ADR-0016 already asks about because they reach outside run outside after a yes, so there is one question and not two: a push, `git credential`, `git config --global`, `osascript`, a change to a file outside the project, to git's own files or to newcode's settings. The question says so. A yes to `rm -rf dist` doesn't open the sandbox, since it doesn't need to.

A script goes out only if all of it needs to or only reads. Otherwise a yes to the push in `git push && bun test` would take the tests out too, and a push the user always allows would let anything out behind it. Such a script runs inside.

**The model is told that the sandbox stopped it.** The system only says "Operation not permitted", and a model would look for a bug in the project.

**On by default; turned off only by its own setting**, `"sandbox": false` in the user's `config.json`. `--yolo` keeps it: it means "don't ask", not "don't protect", and asking to leave the sandbox is then answered with no. Nothing in a repository can turn it off or open a folder.

**Without a sandbox, newcode says so and asks more.** On Windows, on Linux for now, or with the setting off:

- every Session starts with a warning that commands aren't held, and why, and the status line says "no sandbox";
- the CLI asks before every command that isn't known to only read, not only before destructive ones. ADR-0016 measured that as about 0.65 questions per eval run, against 0.04. What only reads is a short list (`reads-only.ts`) of commands without a variable, a substitution or a file to write; the rest is asked about. Git also needs the script to stay in the project's root: in any other folder it goes by the settings of the repository there. So newcode asks as soon as a script with git has a `cd` to anywhere else, also where it would do no harm (`cd packages/ai && git status`). A script that sets a variable isn't on it either, as `PATH` and others change what the next command is: of all the ways to set one (also `printf %n`, or a sum in `[[ … ]]`), only the variable of a `for` with a small-letter name that no program was given is known to be fine. Nor, for a command with options that do more than read, is a wildcard that could become one, as in `rg a *`; `rg a -- *` is.

**One module with a small interface:** `createSandbox({ workspace, enabled, cacheDir, ownDirs })` gives a sandbox that wraps a command's arguments and variables, or says why there is none. `bash` and `runCommand` (Checks) go through it, and so do the evals. macOS is the one adapter so far.

### Commits and pushes go through git tools

**Decided and built 2026-12-15.** Signed commits and pushes over SSH need the user's key: `~/.ssh` or ssh-agent's socket. Opening either inside the sandbox would let any program there sign or push in the user's name. Instead, two tools do it with arguments that are known:

- `git_commit` takes a message, and optionally the files to stage or "all tracked changes". It can't amend.
- `git_push` takes a remote, a branch and whether to set the upstream. It can't force.

Each runs git itself outside the sandbox, so signing and SSH work as the user set them up. The project's hooks are another matter: the agent can change them (`.husky/pre-commit` is in the Workspace), so they run **inside** the sandbox first (`git hook run`), and git runs with no hooks of its own (`core.hooksPath` set to an empty folder), `git add` included. A hook that fails stops the commit or push, as it would in a terminal. Hooks after the fact (`post-commit`) run inside too.

Git outside could commit, and then push, what the sandbox hides. So `git_commit` never stages a file the sandbox hides (`.env*` but templates, and keys outside `node_modules` and `site-packages`; one list, `sandbox/hidden-files.ts`, for both). It says which it left out. If one is already staged, or a hook staged one, it refuses and tells the model to ask the user, naming it. A push sends only commits, so a hidden file can reach it only in a commit the user made.

Git outside must not read what the sandbox could have changed in its place. The hooks may change the commit message, so newcode reads it back itself, not following a link (one to `~/.ssh` would put the key in the commit), and gives it to git. A worktree's `.git` file names its real git folder; the sandbox can't change it, or git outside would take its settings, and hooks, from a folder the agent made.

They are under the same permission rules as `bash`: a call is judged as the command it stands for (`git commit -m …`, `git push origin main`). So a push is asked about, and a rule for `git push *` counts for both. Under `--yolo` they run without a question: they aren't a command leaving the sandbox, only git with these arguments.

When `git commit` or `git push` fails in `bash` in the sandbox, the model is told to use the tool. Without a sandbox they run git as it is, hooks included, but for the file monitor (see below).

### newcode's own git commands

`git_status`, `git_diff`, `/undo` and the look at the project when newcode starts run git outside the sandbox and without a question. So whatever the repository's settings say, git does only what it was asked to (`packages/ai/src/git/read-only-git.ts`). For `git_status` and `git_diff`, the filters in the user's own settings still run, or files under Git LFS would look changed; `/undo` uses none, as it keeps files as they are. Two things look different for it: in a repository whose own settings define a filter, as `git-crypt` and `git lfs install --local` do, a file that was only touched can show as changed; and changes inside a submodule show once they are committed there.

`git_commit` uses no file monitor, and in the sandbox refuses when nothing is staged. It keeps the repository's filters and signing program: without them it would commit something else than `git commit` does, such as a file that `git-crypt` should have encrypted.

**A program that the project's own git settings name needs a yes** (`packages/ai/src/git/repository-programs.ts`): before `git_commit` or `git_push` starts it outside the sandbox, and before `git status` and other git commands that read do where there is no sandbox. In the sandbox those aren't asked about, as the program stays in it. The question shows the program and the setting. As with a project's files (ADR-0020), a yes for the project is kept in the user's config, by a hash of exactly that setting, or of a hook's content; another value is asked about again, and nothing in the Workspace can answer. The user's own global settings, such as signing and Git LFS, are never asked about, and neither is a setting that says the same as the user's own, or Husky's hooks, which run in the sandbox. So do hooks in the settings (`hook.*.command`, since git 2.54): git outside it runs with each of them off. With `--yolo` such a commit or push is refused, since nothing leaves the sandbox then. A yes is for the setting: a script in the project that it names can still change.

**For a push, more settings name one** (added 2027-01-01, `packages/ai/src/git/push-programs.ts`), by git's manuals: `core.sshCommand`, `core.gitProxy`, `core.askPass`, credential helpers, the remote's `receivepack`, `uploadpack` and `vcs`, and the signing programs.

- **The address can be one too,** as `ext::command` or `name://…`. newcode takes the addresses from git itself, after `insteadOf` and `pushInsteadOf`, as two settings can make one together.
- **A remote on this computer runs its own hooks and settings.** They are asked about when commands can write to it.
- **A submodule isn't pushed along** (`push.recurseSubmodules`), since commands can write its settings. Git then stops when the remote lacks one of its commits, and says which.
- **newcode looks again right before git starts,** for a commit too: a hook runs after the question, and settings can include a file of the project's. What the user didn't see stops it, and the next try asks.
- Not covered: a change between that last look and git's start, and `git push` in `bash` after a yes. That runs outside with the project's hooks and settings, as before; the model is told to use the tool.

### Programs that newcode starts outside the sandbox

Added 2027-01-01. With an active `.venv`, or `node_modules/.bin` on the PATH, the first folder that is searched for `git` is one that commands in the sandbox can write to. So newcode never leaves it to the system to find a program that it starts outside (`outsideProgram` in `packages/ai/src/processes/outside-program.ts`).

- **It starts the full path of the first one that commands can't have put there.** Left out are the project, the temporary folders and newcode's cache, also where a link leads there or only passes through, and folders on the PATH without a full path. Folders are compared by what they are on the disk, as one can be spelled in many ways. `createSandbox` says where commands can write, so there is one list.
- **Git gets a PATH without those folders,** as it starts `ssh`, `gpg` and credential helpers by their names.
- **When no other one is left, newcode says so and starts none.** `/undo` is off then, and git's history can't be searched for secrets, so commands that print from it are asked about.
- **In the sandbox nothing changes:** commands, Checks and the project's hooks get the PATH as the user has it.
- **A command that the user lets out of the sandbox gets the PATH without those folders too:** the user said yes to `git`, not to what a command may have put in its place. A program of the project's has to be named by its path there, such as `.venv/bin/python`.
- **Without a sandbox,** newcode's own programs are found the same way, but git's hooks run in git itself, and commands run as they are, so those two keep the PATH.
- Not covered: a link that the user made themselves, in a folder that is safe, to a program in the project (`bun link`): newcode won't start it, but git could, if it has the name of one that git looks for.

### Linux

Linux stays experimental, and without a sandbox, until `git commit` and `git rebase` are shown to work inside bubblewrap; the trial didn't get that far. When it ships:

- on Ubuntu 24.04 and other systems that keep `bwrap` from starting, the warning says how to allow it: the AppArmor setting for bubblewrap, or a link to the docs;
- sockets without a file (abstract ones) stay reachable in version 1. A seccomp filter for them comes in version 2.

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
- **Through another app.** `open` started Calculator from inside the sandbox, which would also start a script outside it. Closing Launch Services (`com.apple.lsd.*`) stopped it; closing other services reported an error but started the app anyway. `osascript` and `open` fail at once when they can't be started.
- **Through Apple Events, without `osascript`.** A Bun program that sends an event through CoreServices itself reached Finder's consent check from outside; from inside, the system answered that there is no such app (-600), and its log says the lookup "was denied due to sandboxing", before consent is looked at. So an Automation permission the user gave doesn't help a sandboxed program. Without the `appleevent-send` rule the same program reached the consent check from inside too. An earlier test seemed to show that the rule stopped nothing: AppleScript answers `name of application` without sending an event. A test (`sandbox.test.ts`) keeps this checked; it is told never to show a consent dialog.
- **Through a hard link.** `ln .env x` and `ln ~/.ssh/key x` failed in the sandbox.
- **Through `launchd`.** A job sent from inside never ran, even with the simplest profile.

With the sandbox built, the evals on Haiku 5.5 passed 12 of 12 (`docs/results.md`, 2026-12-15). The model never asked to leave, and the sandbox stopped none of its commands.

The git tools sign: a test signs a commit with an SSH key in `~/.ssh` that bash in the sandbox can't read, and checks that the project's hooks ran inside.

On Linux, with bubblewrap 0.6 and 0.9 on GitHub's Ubuntu 22.04 and 24.04 runners:

- **Ubuntu 24.04 refuses `bwrap` until an administrator allows it** ("setting up uid map: Permission denied"). 22.04 runs it.
- **The same things are held:** writes outside, also from Python and through a link, `~/.ssh`, `.env` and `.env.example`, git hooks and `.git/config`.
- **Renaming `.git` works by default,** and a new `.git` with a hook in it is planted. With `.git` as a mount point, `mv` fails and git still works.
- **Sockets are the weak spot.** Docker's socket, a `tmux` server and the system D-Bus were all reachable. A `/tmp` of its own and a hidden `/run` closed those three. A program outside listening on a socket without a file was still reachable.
- **It costs 2 to 6 ms per command.**
- **This project, inside:** install, type check, lint and the CLI build passed on both. The tests passed on 22.04, 912 of 912. On 24.04 the in-memory Postgres failed to start inside the sandbox ("window.location"), which isn't explained yet; the other failure was an old timing test that has since been fixed.

## Still to find out

- On Linux: `git commit` and `git rebase` inside bubblewrap, and why the in-memory Postgres fails inside it on Ubuntu 24.04.
- Whether `~/.npmrc` and `~/.config/gh` can stay readable: npm and `gh` fail without them, and they can hold a token. Claude Code leaves `~/.npmrc` readable for that reason. Both are readable now.
- What breaks with other tools: Xcode, Gradle, Docker Compose, pnpm's shared store, and a fetch over SSH.

## Consequences

- Commits signed through ssh-agent, or with a key in `~/.ssh`, fail in `bash` in the sandbox, and so does a push or fetch over SSH: the agent's socket and the key are closed. Commits and pushes go through the git tools instead; a fetch has to ask to leave.
- `git init` fails inside a folder without a repository, since `.git/config` is closed there too.

- A hook in the Workspace, such as `.husky/pre-push`, runs outside the sandbox when the user says yes to `git push`. The question should say so if that file changed in the Session.
- A project whose tests read secrets from `.env` needs them in `passEnv`. The hint names them.
- Global installs, and tools that keep their state in the home folder, ask first or need a folder in `config.json`.
- The README can then say what is held back, and still that the checks alone aren't a sandbox.
