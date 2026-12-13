---
status: proposed
---

# `/undo` reverts a Turn from snapshots in a shadow git repository

`/undo` puts back every file the agent changed in the last Turn, however it changed them. Before and after each tool call that can change files (`edit_file`, `write_file`, `delete_file`, `bash`), the CLI records the Workspace in a git repository of its own, under `~/.local/share/newcode/checkpoints/`. It never writes to the user's `.git`. We chose this because most of what the agent changes goes through `bash`: in five `move-module` runs on Haiku 5.5, each changing about 29 files, the agent used the file tools 10 times in total. An undo that only knows our own tools would miss nearly all of it.

## Considered Options

| | Shadow git (proposed) | `git stash` | Our own file copies |
| --- | --- | --- | --- |
| Changes made by `bash` | Yes | Yes | No, unless everything is copied first |
| Folders without git | Yes | No | Yes |
| A repository with no commit yet | Yes | No | Yes |
| Untracked files | Yes | Only with `push -u`, which takes the user's changes out of the folder | Yes |
| Leaves the user's `.git` alone | Yes | No: adds to their stash list | Yes |
| Needs git installed | Yes | Yes | No |

- **`git stash`** fails on folders without git, and it works on the very thing we mustn't touch: the user's files and stash list, in the middle of a Turn.
- **Our own copies of the files a tool names** are the simplest to build, and exact, but blind to `bash`. Covering `bash` means copying the whole folder before each command. That took 0.7 s for 50,000 files on macOS, which can share the data between copies. Many Linux file systems can't, so there it would be a full copy.
- **Shadow git, recorded only at the start and end of a Turn**, is cheaper, but blames the agent for whatever the user saved in their editor meanwhile. Undo would then delete the user's work.

## How it works

1. **Recording.** The first snapshot starts when the user sends a message, so it is usually ready before the first tool needs it. In a git repository it starts from a copy of the user's index and borrows their objects, so only changed files are read.
2. **Whose change it was.** A file is the agent's if it differs between the two snapshots around one of its tool calls. A change between tool calls is the user's.
3. **`/undo`** records the current state first, so nothing is lost for good. Then it restores the agent's files to how they were before the Turn, deletes files the agent created, and lists both.
4. **Files you changed too.** If a file no longer matches what the agent left, or changed between its tool calls, undo doesn't touch it. It names those files and asks whether to undo the rest.
5. **The conversation stays.** The next message tells the model which files were put back, so it doesn't assume its edits are still there. Credits already spent are not returned.
6. **While the agent is working**, `/undo` asks the user to stop it first. A stopped Turn can be undone like any other.

Measured on an M-series Mac, with files of 2 KB:

| Folder | First snapshot | Each one after |
| --- | --- | --- |
| This repository, without borrowing from its `.git` | 0.4 s | 0.02 s |
| 50,000 files, in git | 0.1 s | 0.1 s |
| 5,000 files, no git | 2.5 s | 0.03 s |
| 50,000 files, no git | 24 s | 0.1 s |

## Decisions to approve

1. **How far back**: repeating `/undo` goes back one Turn at a time, to the start of the Session, also after restarting the CLI. Snapshots are deleted after 7 days.
2. **Big folders without git**: above 10,000 files (about 5 s), cover only the files our own tools name, and say so before the first change. This is what happens if someone starts newcode in their home folder.
3. **Ignored files**: what `.gitignore` excludes (`node_modules`, build output) isn't recorded. An ignored file that a file tool changes, such as `.env`, is recorded by name just before.
4. **No `/redo` in the first version.** The state from before each undo is kept, so it can be added later without changing the format.

## What undo will not cover

The CLI says this where it matters, rather than leaving it to be found out:

- **Anything outside the Workspace's files**: databases, pushes, deployments, installed packages. Asking before dangerous commands is the Permissions item's job.
- **Git commits the agent made.** Files go back, the commit stays, and undo names it.
- **Ignored files that `bash` changes or deletes.**
- **Files over 50 MB.**
- **A file the user saves while a tool is running** counts as the agent's. It can still be recovered, since undo records the state first.

## Consequences

- Copies of the user's files, including untracked ones and any `.env` a tool edits, stay on their machine for up to 7 days, in a folder only they can read. They are never sent anywhere.
- Git repositories inside the Workspace are invisible to the outer one: a test change inside one went unnoticed. Each needs a shadow repository of its own.
- Git stores only whether a file is executable. A file the agent deleted comes back readable by others even if it was private (`0600`), so undo must record and restore the permissions of private files itself.
- Line endings and Git LFS filters must be switched off in the shadow repository, or files would not come back byte for byte.
- Borrowed objects can disappear if the user prunes their repository. Undo checks that it has everything before it changes any file.
- Without git installed there is no undo. The CLI says so once.
- It depends on tools running one at a time, which `chat-screen.test.ts` proves (PR #28).
