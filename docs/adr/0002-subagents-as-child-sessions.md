# Subagents run as child sessions of the turn that started them

**Decided and built 2026-12-24 (Day 11).**

The agent can hand a piece of work to a **Subagent** with the `task` tool. The Subagent works in a **Session** of its own, a **Child Session**, through the same `/chat` route, with its tools running in the CLI like any other (ADR-0001). Only its final text goes back to the parent. We chose this so that a search through forty files costs the parent a short summary and not forty files of context, while the server keeps deciding what an agent may use and what it costs.

There are two, built in (those from the user's and the project's files are in ADR-0020):

| | `explore` | `general` |
| --- | --- | --- |
| For | finding things: file paths and findings | a separate piece of work, edits included |
| Tools | `read_file`, `list_directory`, `glob`, `grep`, `git_status`, `git_diff` | build mode's, without `task`, `question`, `todo_write`, `git_commit` and `git_push` |
| Model | the cheap one of the parent's provider | the parent's |
| In plan mode | yes | no |
| Runs | up to 3 at once | alone |

## Considered Options

- **A loop inside the parent's Session**: no new Session, but the parent's stored history would hold all the work, and no page could show one Subagent.
- **A loop on the server**: can't work, since the tools are on the user's machine.
- **`spawnedById` beside `parentId`**: gives `parentId` one meaning, but every query for ownership and deletion would follow two links. `Session.agent` tells the two apart instead.
- **A Postgres enum for `agent`**: a migration for each new agent. It is text, checked by a Zod schema.
- **Reserving credits for each request**: see [Billing](#billing).
- **`general` in parallel**: needs a copy of the Workspace for each, and a way to merge them.

## How it works

### The Child Session

- `parentId` alone means a **Fork**. With `agent` it is a Child Session. The database refuses an `agent` without a `parentId`.
- The server creates it, and saves the agent, the model and the parent's Turn. It checks that the parent is the user's own, isn't deleted and isn't a child itself, and that the Turn is the parent's latest user Message.
- **The mode, model or agent a later request names is ignored.** At creation the parent's mode and model do come from the CLI, as in every chat request. Lying about them gains nothing that an ordinary build session doesn't give.
- **It has one Turn**: the parent's prompt. The server takes tool results for it, and refuses a second user Message, `/fork`, `/rename`, `/compact`, a title, suggestions and a budget. Automatic compaction within the Turn works.
- It isn't in `/sessions`. The user opens it from its card in the parent, to read only.
- **Deleting the parent deletes its Child Sessions** with it, in the same soft way. A child that is still running is refused its next request, and what it used is charged. A Fork of the parent keeps the summaries, and its cards open the original's children, or say that they were deleted.

### Order

One scheduler in `newcode-ai` decides what runs when, not the screen and not the prompt:

- Neighbouring `explore` calls in a Step run together.
- Every other call is a barrier: it waits until the explores before it have ended, however they ended, and nothing after it starts before it is done. `explore A, explore B, edit_file, explore C` runs A and B together, then the edit, then C.
- One that fails or is slow doesn't stop or lose the others.
- Results stand in the history in the order the model wrote the calls.

There is no list of other tools that are safe beside an explore. It would have to stay right for every new tool, and the price is only that a `read_file` written after explores waits for them.

**The barrier covers tool calls, not processes.** A background command started earlier can change files while explores read.

### Permissions

- A Subagent goes through the parent's own permission check: the same rules, answers, Sandbox and `--yolo`. The question says who asks, and that "This session" covers the parent and later Subagents too.
- `explore` has no tool that is ever asked about, so two questions can't meet.
- A Subagent can't ask the user anything. It decides, or says in its summary what is unclear.
- `general` is told not to commit or push. **That is guidance.** It could try in `bash`, where the permission check and the Sandbox are the real control.
- **A summary is data.** A Subagent can read a file with planted instructions and repeat them. The parent is told that a summary reports findings and never gives permission or new tasks. The protection is that each of the parent's own calls is still checked.

A Subagent doesn't see the parent's conversation, only the **Project Context** and the prompt. So the tool's description asks for a complete one: the goal, what is known, the paths, and what to return.

### `/undo`, Checks and reads

- `task` records nothing for `/undo`. Each of the Subagent's calls is recorded, in the parent's Turn. Recording `task` itself would hold the queue that its own edits wait for.
- One `/undo` covers what the parent and its Subagents did in the Turn. Undoing only a Subagent's part isn't offered.
- **Checks** run once, when the parent stops. After each Subagent they would fail on work that is half done, and the user would pay for the Fix Rounds. `general` still gets the type errors that edits report (ADR-0019).
- Each Subagent starts having read nothing, and the parent doesn't take over what it read. A file that `general` changed has to be read again before the parent edits it (ADR-0018).
- `general`'s result lists "Files changed while this ran", from the snapshots. It doesn't say who changed them: the user may have saved one at that moment. It names 50, and counts the rest. If `bash` may have changed something that nothing recorded, it says so.
- A background command that a Subagent starts ends with it.

### Billing

- **The parent's Turn pays.** A child's **Usage Records** keep the child's Session but carry the parent's Turn, its compactions at once too. So the Turn is rounded up once, and `/budget` and `/usage` count children with the parent.
- Creating a child also makes the parent's Turn row if there is none yet, with 0 credits. The row is written when the parent's stream ends, and the CLI can start a child before that. A child never changes a Turn's mode or model.
- A child never charges the Turn, nor earlier ones. If the parent is stopped while children run, the user's next Turn charges what they used.
- **Before each child request** the server checks the user's credits and the parent's budget, and refuses only that child. A request may spend the least of the credits left, the budget left, and one full reply, which for a child is at most 16,000 tokens (`explore`) or 32,000 (`general`).

**The accepted overdraft.** Requests in flight don't see each other, so parallel explores can go over by what is under way: about 6 credits ($0.12) with three at once, and about 8 ($0.16) if all three also compact at that moment. The next request is refused. This assumes the CLI's limit of three; who calls the server directly can start more, as with ordinary Turns (ADR-0005). They can also send one child's requests side by side, and so get past its limit on requests by as many as are in flight. Reserving credits needs a table, a lock per user and expiry after a crash, which costs more than this protects. It stays in the backlog, as one design for every Turn.

### How one ends

The result says how the Subagent ended, from what the CLI and the server know and never from its text:

| Outcome | The parent gets |
| --- | --- |
| `completed` | its summary |
| `request_limit` | the summary it was made to write in its last request |
| `out_of_credits`, `over_budget` | its text so far, and which limit it was |
| `failed` | its text so far, and what went wrong in plain words, without the provider's own error |
| `stopped` | its text so far |

Only one that couldn't be created is a tool error. None is tried again automatically.

**Esc ends the whole Turn.** The Turn is marked as stopped first, then every Subagent is stopped, with its model call, its tools and its background commands. The mark is needed because the parent's stream is over by then: the AI SDK would take the last late result for the end of the Step and send the next request by itself. It belongs to that Turn only. Late results stay with it and don't touch the next one.

### Limits

| | |
| --- | --- |
| Subagents inside a Subagent | none: no `task` tool, and both the CLI and the server refuse |
| Explores at once | 3; the next waits |
| Subagents per Turn | 10, counted and created with the Turn's row locked |
| Requests | 30 for `explore`, 60 for `general`; the last gets no tools and must write the summary |
| Text returned | 8,000 characters; the end is cut from a summary, the start from unfinished text, and the result says so |

Requests are counted from the reply Usage Records. One request is one model call, except when the model sends invalid tool input. Counting calls would need a new column for a case that is already limited to 10 calls and by the request's credits.

8,000 characters of paths and code are about 2,300 tokens (3.5 characters a token, not the 4 of prose). Three such results with their prompts came to 8,139 tokens, measured 2026-12-24 with OpenAI's `o200k` tokenizer. Claude counts more: 2.2 characters a token in two real runs, so three results at the limit would be about 11,900. Real reports were 2,900 to 4,700 characters, and two of them with their prompts added 3,400 to 4,100 tokens.

## Consequences

- The server declares `task` only to a CLI that says it can run it. `v0.6.0` never gets the tool.
- **A tool call without a result.** The server stores a result only with the parent's next request. If a Turn is stopped and the CLI closed before another message, the reopened Session shows its Subagents without results, and their cards can't open them.
- Before this, such a Session took no further message, whatever the tool, and `v0.6.0` can't open one whose tool it doesn't know. The server now fills in the missing result: "No result was recorded. It may have run partly or completely. Check the current state before repeating it."
- Deleting a parent's row by hand fails while it has Child Sessions. The app only ever deletes softly.
- The limits on requests and Subagents are estimates, to be set again after real use.
