# The CLI asks before a tool call that can't be undone

**Decided and built 2026-12-14.**

Before the agent runs a command that deletes files, discards work or reaches outside the project, the CLI asks. Everything else runs. A few commands are never run.

```
Run this command?
rm -rf node_modules  deletes folders and all that is in them
  Once          run it this time
  This session  don't ask about this again until newcode closes
  This project  never ask about this again here
  No            and say what to do instead
```

**This is a gate, not a sandbox.** It stops mistakes and instructions hidden in a repository. It can't stop a program that sets out to do harm: `bun test` runs the project's code, and no reading of the command line shows what that code does.

## Considered Options

How often each policy would have asked, estimated from 334 saved eval runs:

| | Asks about | Questions per run |
| --- | --- | --- |
| Ask before every edit and unknown command (the sprint plan) | edits, deletes, and `bash` outside an allow-list | about 5.6 |
| Ask before unknown commands | `bash` outside an allow-list | about 0.65 |
| **Ask before destructive commands (chosen)** | a list of commands that destroy or reach outside, and any command the CLI can't read | about 0.04 |

The user chose the last one on 2026-12-14. A question that comes five times a task is answered without reading, and then protects nothing. File edits don't need one, because `/undo` puts them back (ADR-0014).

**The price: a harmful command that isn't on the list runs.**

After the build, three runs of the whole eval on Haiku 5.5 (36 tasks each, all passed) would have asked 6, 8 and 3 times, always about an `rm`: of the agent's own files, or of the old file in the task that moves a module. The last run was on the final code. Real projects will differ: there it's mostly pushes and changes on GitHub, see below.

## How it works

1. **The command is read the way bash reads it** (`read-shell.ts`): quotes, substitutions, heredocs, loops, functions. Each command in a script is judged by itself, also behind `env`, `xargs`, `bash -c` or `find -exec`. What bash could read in two ways isn't guessed at: the CLI asks.
2. **Variables are filled in** (`variables.ts`). The script is followed in order. A value counts as the only one if its assignment surely ran before, in the same shell, and no function, loop or trap sets the variable too; after `[ -n "$CI" ] && RUN=echo`, `$RUN rm x` is also read as `rm x`. After `eval` or `source`, any variable may be something else. The work for one script has a limit, and past it the CLI asks. The word that `xargs` adds counts as unknown.
3. **Each command is looked up** (`command-risk.ts`, with the table in `known-commands.ts`): safe, ask with a reason, or never. Options are read by one parser (`options.ts`) that knows which ones take a value. The folder is followed through `cd`, and where that may have failed, both folders count. What is in a loop, a function or a `trap` can run later than it is written, so for it every folder of the script counts.
4. **Rules are applied** (`evaluate.ts`). The last rule that matches a command wins. For a whole script the strictest result counts: `deny`, then `ask`, then `allow`.
5. **The user is asked** (`permissions.ts`), before the Checkpoint is taken. Otherwise files the user saves while deciding would count as the agent's.

Both the CLI and the eval runner go through `createGuardedRunTool`, so the eval measures the same product. It answers "once" to each question and records it.

## Decisions

**Nothing in a repository can grant a permission.** The sprint plan had "Always for this project" write to the repository's `newcode.json`. A cloned repository could then bring its own permissions. So no `newcode.json` is read or written; the answer goes into the user's `~/.config/newcode/config.json`, under the Workspace's path, like the answer for Checks (ADR-0015). `AGENTS.md` and the other instruction files reach the model as text and never reach the rules.

**A remembered answer covers exactly that command, in the project's root folder.** Allowing `rm -rf dist` doesn't allow `rm -rf src`, nor the same words after a `cd`. "Always" isn't offered where the same text can mean something else next time: with a variable in it, with input from a pipe or a file, as in `xargs rm`, or after the script has set a variable or defined a function. Broader rules are possible, but only written by hand.

**Some commands are never run**, whatever the rules or `--yolo` say: `sudo`, `rm -rf` of the home folder, the root or a folder that holds the project, a download piped into a shell or an interpreter, and writing to a disk device. The model is told to give the command to the user instead.

**A force push asks.** The plan refused it, but §5.1 of the plan, which is newer, says to ask.

**Nothing is preselected, and Esc means no.** An Enter meant for something else must not allow a command.

**If the rules can't be read, the CLI asks about every command, edit and file that is read,** and searches skip every file. One of them may have said no. The file is never overwritten while it isn't valid JSON.

**`bash` gets an allow-list of environment variables.** `PATH`, `HOME`, the language and the toolchain paths pass; everything else is kept back, since no pattern knows every secret's name. Checks get the same list. The user adds names with `"passEnv"` in `config.json`. When a command fails and seems to miss a variable that was kept back, the user sees a hint that names it, `passEnv` and the file, and the model is told the name too. Neither is shown the value. A project can print any name to get such a hint, so it also says who would see the value.

**newcode itself runs without those variables too** (added 2027-01-01). The system shows any program of the user's what another one was started with, and no rule of the sandbox closes that. So before it reads anything of the project, newcode starts again in the same process (`process.execve`, `apps/cli/src/lib/own-env.ts`) with what commands get, `passEnv` and what it needs itself. It stays the same process, so the terminal, its keys, the folder and the exit code are as before. It leaves the names that are missing, with its process id, which also stops it from doing so twice.

- A name added to `passEnv` counts from the next start: newcode doesn't have the value any more.
- **Still open:** the same variables in the user's other programs, such as the shell that started newcode, and a proxy address with a password, without which newcode can't reach its server. If the restart fails, newcode goes on, and `/permissions` says so.
- **This needs Bun 1.3.14,** the first with `process.execve`. newcode asks for 1.4.0, since the marks of ADR-0017 need that.

**newcode's own settings are always asked about**, also when the home folder is the project. Who can write `config.json` can allow anything.

**A file that may hold secrets is asked about before the model gets it** (added 2026-12-27). What was sent to the model provider can't be taken back, and `/undo` doesn't cover it.

- One list says which files those are, `sandbox/hidden-files.ts`: `.env*` but not templates such as `.env.example`, keys and certificates, and `~/.ssh` and the like. The sandbox, `git_commit` and `@file` use it too. A link counts as what it leads to, and as what it is called.
- The question names the file and says that its content will be sent to the model provider.
- Every tool that shows a file's content is judged as `read_file`. The edit tools are too, because a refused edit gives the model the file (ADR-0018) and an edit gives it the lines around the change. So is `git_diff` with a `path`. A new file, or `delete_file`, shows nothing.
- `grep`, and `git_diff` without a file's `path`, can't ask about each file. They leave these out and name them, whether or not they match: otherwise a search could guess a secret letter by letter. They do so also after the user allowed `read_file` for one.
- Rules for it name the tool `read_file`. **A `deny` wins over every other rule there**, also one that comes later, and counts for a link by either name. An `allow` counts only for the file itself. A search leaves out what a rule denies or asks about.
- **Where nobody can answer, it isn't read.** `--yolo` runs what can be undone or repeated, but it doesn't send a secret. Only a rule that the user wrote or saved allows that. The evals say no too, unless a task sets `allowsSecretFiles`.
- `@file` still refuses these files, since there nothing is asked.
- **A secret that a command gave another name still is one** (added 2027-01-01), where the sandbox marked it (ADR-0017). All of the above goes for it under its new name, and `git_commit` leaves it out as it does `.env`. An "always" counts for the name it has then.
- **A yes counts for what was asked about.** If a marked file took the place of another after the question, the tool refuses it, and the next call asks.

**A command that prints such a file is asked about too** (added 2026-12-27), since the model gets what a command prints (`secret-commands.ts`).

- **Without a sandbox**, before a command that prints a file with such a name (`cat .env`, `head < .env`, `cat .e*`), or that searches a folder with one in it (`grep -r KEY .`). In the sandbox these fail by themselves.
- **Everywhere, before a git command that prints files from history** (`git show`, `git log -p`, `git diff`, `git grep`, `git cat-file` and the like), if git tracks such a file or ever did. The sandbox can't stop these: git keeps old files in objects of its own. To find their names newcode runs git itself, outside the sandbox and before any answer, in the folder that the command names. A clone can hold a whole repository there, so settings that start programs are switched off.
- `git-secrets.ts` finds out by reading the names of all files in the commits that branches, tags, stashes and the reflog lead to. That took 0.2 seconds in this repository and 3 in one of 17,000 commits; after that it reads only what is new. After 10 seconds it gives up, and then such a command is asked about without a name.
- What can't show the file isn't asked about: `git log`, `git diff --stat`, `git show HEAD:src/a.ts`, `git diff -- src`, `git diff -- . ':(exclude).env'`. `ls .env` and `wc .env` neither. `git show HEAD:config` is asked about if a secret is in that folder.
- As with `read_file`, `--yolo` refuses these, and tells the model how to leave the file out.
- Here the rules for `bash` count, not those for `read_file`: an `allow` for `git *` includes `git show HEAD:.env`.
- `git push` runs outside the sandbox after a yes, with the commands next to it if they only read. Not if one of them prints a secret: then all of it stays inside.

**The question shows all of the command.** Control characters are spelled out, since a terminal would hide what stands between them. What doesn't fit on the screen is on more pages. Until all of them were shown, "No" is the only answer, and only a question that fits on one page can be allowed for longer than once.

**The prompt says where a refusal comes from.** Without that, Haiku took "use bun run clean" for an instruction that someone had planted in the tool result, and ignored it. With it, the model did what the user said in 12 of 12 runs.

## What it doesn't cover

- **Commands that aren't on the list**, as above.
- **The project's own scripts.** `npm run x` is judged by the script's name (`deploy` asks), not by what it does.
- **Sending data with a plain GET request**, such as a secret in a URL.
- **File names that are only known once the command runs.** `echo x > "$FILE"` isn't asked about if neither the script nor the environment says what `FILE` is, nor is `xargs sed -i`. Asking would stop much ordinary work. Where the unknown word decides what runs, as in `bash -c "$X"` or `xargs git`, the CLI does ask.
- **Secrets that a script reads. Without a sandbox (Linux, or turned off), any program the agent may run can read every file that the user can:** `.env`, `~/.ssh`, `~/.aws`. That goes for the project's own tests and scripts, `python3 x.py` and `make`. newcode asks before such a program, because it isn't known to only read, but the question can't say what it will read, and under `--yolo` it runs. Only a sandbox closes this.
- **Secrets that `bash` prints in ways newcode doesn't know.** By name it knows common commands only. Not covered:
  - a copy: `cp .env x` asks without a sandbox, but not as a secret, and then `cat x` runs. Under `--yolo` both run
  - git run by a script or an alias, also in the sandbox, and commits that no branch, tag, stash or reflog entry leads to
  - a file that was renamed in git: it is known by the names on the list only
  - a recursive search of a folder with more than 50,000 entries, after those
- **Secrets in other files,** such as a password in `config.ts` or `~/.npmrc`, and a copy of `.env` under another name. In the sandbox a command can't make such a copy, and a `.env` that it renames is still known. Without one, it can do both.
- **The variables of the user's other programs,** such as the shell that started newcode. `ps` and `/proc` are asked about, but a program can read them in other ways.
- **Edits when `/undo` can't cover them.** Without git installed there are no Checkpoints, and edits still run unasked.

## How it was tested

Four security reviews attacked it, and every finding is a test (`bypasses.test.ts`).

| Review of | Found | Main causes | What changed |
| --- | --- | --- | --- |
| the first version | 14 ways past it, such as `bash -ce` | options matched by pattern; shell grammar read wrongly | one option parser, a new reader |
| the second | 11 groups, such as `xargs -0 bash -c` | an unknown word counted as harmless; code judged where it is written, not where it runs; a long question drew its lines over each other | `variables.ts`, folders for code that runs later, pages in the dialog |
| the third, by a fresh reviewer | 5 serious, such as `[ -n "$CI" ] && RUN=echo; $RUN rm x`, and a script that froze the CLI | a variable looked up for the whole script at once | variables followed in order, with a limit on the work |
| the fourth, by the same one | 5 serious, such as a function that changes a variable, or `false && X=echo; a \| b && $X rm x` | `&&` lists worked out after reading; assignments that replaced too much | the reader numbers the lists; more limits |

The fixes after the fourth review were tested, but not reviewed again. Each review found ways past the version before it, so expect that there are more: this is a gate, not a sandbox, and an OS-level sandbox is in the backlog.

Many of the tests run the script in real bash with a harmless stand-in for `rm`, so they test what bash does and not what we think it does. A throwaway fuzzer did the same with random scripts. Against the first version it missed 14 of 1,500. An earlier text here said "no real miss in 26,000" for the third. That was wrong: the fuzzer's random numbers repeated, so 30,000 scripts were only about 3,900 different ones, whatever the seed. The reviews after it found what the fuzzer should have. With that fixed, the version after the fourth review has no real miss in 19,378 different scripts. (It reported two, both `bash rm x`, which only runs `rm` if `rm` is a shell script, like the stand-in.)

How much it asks stayed the same: 405 of 2,201 commands from real sessions on this repository (18%), mostly changes on GitHub, pushes and `rm`.

## Consequences

- A new command that destroys or publishes has to be added to `known-commands.ts`, with a case in `evaluate.test.ts`.
- Projects whose tests read secrets from the user's shell environment fail until the user adds the names to `passEnv`. Those that read their own `.env` don't notice.
- A new tool that shows a file's content has to be judged as `read_file`, or leave out what `isKeptBack` says.
- An older newcode can't read a `config.json` that has a rule for `read_file`, and then asks about everything.
- The prompt is on the server, so deploy the server before the CLI. In the other order the gate still works, but the model may ignore what the user typed.
