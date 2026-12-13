# `/undo` reverts a Turn's files from snapshots in a shadow git repository

`/undo` puts back every file the agent changed in a Turn, however it changed them. Before and after each tool call that can change files (`edit_file`, `write_file`, `delete_file`, `bash`), the CLI records the Workspace in a git repository of its own, under `~/.local/share/newcode/checkpoints/`. It never writes to the user's `.git`. We chose this because most of what the agent changes goes through `bash`: in five `move-module` runs on Haiku 5.5, each changing about 29 files, the agent used the file tools 10 times in total. An undo that only knows our own tools would miss nearly all of it.

**Undo restores files only.** Commits, installs and migrations the agent ran are not undone, nor is anything else outside the Workspace's files. The CLI says so each time.

## Considered Options

| | Shadow git (chosen) | `git stash` | Our own file copies |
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
3. **What undo may delete.** Only a file that the snapshot before the tool shows wasn't there. Each snapshot also lists what it doesn't hold: ignored files, files too big or unreadable, repositories inside the Workspace. Without that list, an agent that took `node_modules` out of `.gitignore` would seem to have created all of it.
4. **`/undo`** records the current state first, then restores the agent's files to how they were before the Turn and deletes the ones it created. It shows both lists.
5. **Files you changed too.** If a file no longer matches what the agent left, or changed between its tool calls, undo doesn't touch it. It names those files and asks whether to undo the rest.
6. **The conversation stays.** The next message tells the model which files were put back, so it doesn't assume its edits are still there. Credits already spent are not returned.
7. **A tool that is still running** when the user stops a Turn finishes first; undo waits for it.

Measured on an M1 Pro, with files of 2 KB. A tool call that can change files takes two snapshots:

| Folder | First message, in the background | Added to each such tool call |
| --- | --- | --- |
| This repository | 0.8 s | 0.1 s |
| 5,000 files, in git | 0.3 s | 0.1 s |
| 50,000 files, in git | 1 s | 0.5 s |
| 5,000 files, no git | 3.6 s | 0.1 s |
| 50,000 files, no git (only named files) | 0.2 s | 0.04 s |

## Limits

Decided 2026-12-13.

- **How far back**: one Turn per `/undo`, back to the start of the Session, also after restarting the CLI. A Turn can be undone for 7 days; then its snapshots are deleted.
- **Disk**: 1 GB for all snapshots on the machine. Past that, the Sessions used longest ago go first, then the oldest Turns of the current one.
- **Big folders without git**: above 10,000 files, or 500 MB to read for one snapshot of any folder, undo covers only the files our own tools name, and the CLI says so before the first change. The same goes for the home folder.
- **Ignored files** aren't recorded, with one exception: small files that are hard to get back, such as `.env*` and `*.local`, keys and local credentials, up to 1 MB each. They are recorded whichever tool changes them. So is any file a file tool names. The list is in `packages/ai/src/checkpoints/precious-files.ts`.
- **No `/redo` yet.** The state from before each undo is recorded in the same form as a tool's change, so a mistaken undo can be reversed later.

## What undo doesn't cover

- **Anything that isn't a file in the Workspace**: commits, pushes, installs, migrations, deployments. If the agent moved the repository's `HEAD`, undo names the commits that stay. Asking before dangerous commands is the Permissions item's job.
- **Other ignored files that `bash` changes or deletes**, such as `node_modules` and build output. Undo can't name these, because nothing recorded them.
- **Files over 50 MB**, and a repository the agent added or removed inside the Workspace. Undo names them.
- **Empty folders**, and a change of permissions alone. Git records neither.
- **A file the user saves while a tool is running** counts as the agent's. Its content is still in the snapshot taken before the undo.

## Consequences

- The snapshots hold copies of the user's files, **secrets included**. The folder is readable by its owner only (`0700`), and nothing in it is ever sent anywhere. Deleting `~/.local/share/newcode/checkpoints` is always safe and only loses the ability to undo.
- Git repositories inside the Workspace are invisible to the outer one, so each gets a shadow repository of its own, up to 10.
- Git stores only whether a file is executable. The CLI records other permissions itself, so a deleted `.env` doesn't come back readable by everyone.
- Line endings and Git LFS filters are switched off in the shadow repository, and files they apply to aren't borrowed from the user's objects. Otherwise files would not come back byte for byte.
- Borrowed objects can disappear if the user prunes their repository. Undo checks that it has everything before it changes any file.
- Without git installed there is no undo. The CLI says so once.
- If a snapshot fails, or the CLI is killed while a tool runs, undo says the Turn isn't fully covered.
- It depends on tools running one at a time, which `chat-screen.test.ts` proves.
