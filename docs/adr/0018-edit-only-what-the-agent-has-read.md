# Edit only what the agent has read, and match its edits loosely

**Decided and built 2026-12-17 (Day 8).**

A file tool may change a file that exists only if the agent read it in this **Session**, and only if the file hasn't changed since. Otherwise nothing is changed, and the model is told to read it again, with the file's text if it is small (see [below](#a-refusal-shows-the-file)):

```
Read src/a.ts with read_file before changing it. Nothing was changed.
src/a.ts changed since you last read it, perhaps by the user. Read it again before changing it. Nothing was changed.
```

When the agent's `oldString` doesn't match the file exactly, the edit is tried loosely before it fails: ignoring whitespace at line ends, then the amount of indentation and spacing, then quotes and dashes that differ only in style, then a block whose first and last lines match and whose middle is close. A match must be the only one. If two places match, nothing is changed, and the model is told their line numbers.

## Why

- **The user edits too.** A model that writes from what it read an hour ago undoes the user's work without a word, and `/undo` can't tell which change the user wanted to keep.
- **Most failed edits are near misses.** A model copies tabs as spaces, drops a trailing space, or turns `’` into `'`. Each failure costs a model call to read the file again and retry. A fixture of 30 such cases written by hand (`packages/ai/src/edits/failed-edits.test.ts`) and the real ones recorded in eval runs (`real-edit-cases.json`) all pass. Today's models miss rarely: about once in 200 edits in the Day 8 runs.
- **A loose match must never guess.** Two places that match loosely are as likely to be wrong as right, so ambiguity fails with line numbers instead.

## How

- The CLI keeps the content of every file the agent read or wrote, by its real path, for the Session (`createFileReads`, `packages/ai/src/edits/file-reads.ts`). It is kept in memory, and a new Session starts empty.
- **The content, not the modification time**, decides whether a file changed: a hash of what was read against what is on disk now. A save that changes nothing doesn't count, and an edit within the same second does.
- Creating a file needs no read. Replacing one with `write_file` needs one, as an edit does: in the Day 8 eval runs, before this rule covered it, Haiku 5.5 answered a refused edit 6 times by writing the unread file whole. What the agent wrote counts as read.
- `read_file` gives the model each line with its number (added 2026-12-25), so that it doesn't count lines itself. The numbers are only in the text the model reads, never in the stored output. Models copy them into edits now and then. If the old text of an edit or a patch has them, they are taken off old and new text. If only the new text has them, or a whole file's content, the change is refused, since they could also be meant (`packages/ai/src/edits/line-numbers.ts`).
- Only `read_file` counts, and a refusal that gave the whole file. A `cat` in `bash` doesn't: the CLI can't tell what a command showed the model.
- `multi_edit` applies several edits to one file, all or none. `apply_patch`, in the `*** Begin Patch` format OpenAI's models are trained on, changes several files, and is given only to models whose registry entry says `capabilities.applyPatch`. It checks every file before it changes any, and each file it touches is asked about as `write_file`, `edit_file` or `delete_file` would be.
- What the user sees and what the model reads differ: the tool's output keeps a unified diff for the screen. The model gets the diff of what it edited, to check the edit, and never the content of a file it wrote.

## A refusal shows the file

**Added 2026-12-25.** When `edit_file`, `multi_edit`, `write_file` or `apply_patch` is refused under this rule, the refusal also gives the file's text as it is now, numbered as `read_file` numbers it. The model can check its change against that and send it again. Before, it had to call `read_file` first, which is one more request with the whole conversation.

- **The change is never applied, however well it would fit.** The model wrote it without the file, or for an older version.
- **Only a whole file is shown**, and only one that a `read_file` with its default limits would give whole (120 lines, 6 KB). Any other gets the old message and stays unread. A patch has that one limit for all its files; those that don't fit get the old message. The same code reads the page (`readPage`), and a file outside the Workspace is refused before that.
- **It counts as read from the model's next request on**, not at once. A model can make several calls in one step, and the others were written before the text was there. Whoever sends requests calls `reads.startRequest()`: the chat, `runSubagent` and the evals. If one forgets, edits stay refused; nothing is changed unseen.
- **The refusal and the instructions must both say so.** The instructions said "only read_file counts as a read", and Haiku 5.5 followed that over the refusal: given the text of the file, it still read it again in 38 of 40 samples of the same moment. With the rule changed ("When the refusal gives you the file, that counts as reading it"), it sent the change again at once in 39 of 40. For the same reason, a refusal that shows a file says "You hadn't read it yet", not "Read it with read_file".
- **The text isn't stored or shown.** The CLI keeps it in memory and sends it with each request, as it does the rest of the conversation. The server cuts it before it stores the reply (`toStoredReply`), and the screen and exports cut it too (`withoutShownFiles`). A session that is opened again has no file read, so it doesn't need it.

The trade-off: a refusal costs up to about 2,000 tokens, which stay in the conversation, also when the model would have gone on without the file, and a model could learn to edit first and look later. That is slower for it than reading first, and changes nothing unseen.

## Considered Options

| | Read first, by content (chosen) | Read first, by modification time | Warn, then edit | No rule |
| --- | --- | --- | --- | --- |
| Keeps the user's edits | Yes | Misses a change within a second | No: the model often ignores it | No |
| Extra model calls | A read before the first edit of a file | The same | None | None |
| Cost per edit | A hash of the file | A `stat` | None | None |

## Consequences

- The model reads a file before its first edit. Today's models mostly do already. In the Day 8 eval runs, Haiku 5.5 tried to edit `CHANGELOG.md` without reading it once, read it, and finished the task.
- The server declares the new tools, so it must be deployed before a CLI that runs them.
- Stored outputs from before this change still load: their new fields are optional.
- `/undo` covers every file a patch names, as `checkpoints/tool-files.ts` lists them.
