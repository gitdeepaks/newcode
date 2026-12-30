# newcode

newcode is a terminal coding agent: the agent's reasoning runs on the newcode server, while its tools act on the user's machine. This glossary fixes the words we use for that.

## Conversation

**Session**:
A persisted conversation between one user and the agent, made of ordered **Messages**. A Session belongs to exactly one user.
_Avoid_: chat, thread, conversation

**Fork**:
A **Session** made from a copy of another's **Messages**, up to the reply to one of the user's. It starts with nothing spent and its own `/undo` record; the original is unchanged.
_Avoid_: branch, clone, duplicate, child session

**Subagent**:
An agent that the agent hands a piece of work to, with a prompt of its own and fewer **Tools**: `explore` only reads, `general` can also change the **Workspace**, and the user can add others with an **Agent File**. It sees the **Project Context** but not the conversation, and only its final text and how it ended come back.
_Avoid_: worker, background agent, task (that is the **Tool**)

**Child Session**:
The **Session** a **Subagent** works in, with a single prompt and no more. It belongs to the **Turn** that started it, can only be read by the user, and is deleted with its parent. Not a **Fork**, which is the user's own Session.
_Avoid_: sub-session, nested session

**Task List**:
The steps the agent keeps for multi-step work with `todo_write`, each pending, in progress or done. Each call replaces the whole list, and the CLI shows the latest above the composer.
_Avoid_: todos, plan, checklist

**Message**:
One entry in a **Session**, made of ordered **Parts**: from the user, from the assistant, or a **Compaction**.
_Avoid_: chat message, entry

**Part**:
A typed piece of a **Message**: text, reasoning, or a **Tool Call** with its result.
_Avoid_: chunk, block

**Turn**:
Everything from one user **Message** until the agent stops and waits for the user again. A Turn spans one or more **Steps**, and includes the work of the **Subagents** it starts.
_Avoid_: request, generation, completion

**Step**:
One model call within a **Turn**, ending either with text or with **Tool Calls** for the CLI to run.
_Avoid_: iteration, round, round-trip

**Model Context**:
The messages actually sent to the model for one **Step**: the system prompt, then the history since the latest **Compaction** (its summary first), or the whole history if there is none. If that still passes the **Context Budget**, the oldest **Tool Call** outputs are replaced by `[output pruned]`, and only then earlier **Turns** are dropped. Built by `buildModelContext`; the stored **Session** history is never changed.
_Avoid_: context window (that is the model's limit), history

**Context Budget**:
How many tokens of **Model Context** a model may be sent: 80% of its window after room for the reply, or of the input size where its price goes up, and at most 120,000. The context meter shows how much of it is used; at 100% the server makes a **Compaction**.
_Avoid_: context limit, context window (the budget is smaller)

**Compaction**:
A summary that stands in for a **Session**'s older history in the **Model Context**, stored as a system-role **Message** that says where the history kept word for word begins. Made by a cheap model of the same provider, at the **Context Budget** or on `/compact`. The **Messages** it covers stay stored and visible.
_Avoid_: truncation, pruning (that only drops **Tool Call** outputs)

**Project Context**:
What the CLI tells the model about the **Workspace** at the start of a **Session**: the instruction files that apply (`AGENTS.md` or `CLAUDE.md` from the git root down to the **Workspace**, `.newcode/instructions.md`, and the user's own `~/.config/newcode/AGENTS.md`, or `~/.claude/CLAUDE.md` if they opted in) and an environment block (directory, OS, shell, date, git branch, directory tree). Collected by `discoverProjectContext`, sent with every chat request, and rendered into the system prompt.
_Avoid_: rules, memory, system prompt (the prompt includes it)

**Chat Error**:
Why a **Turn** failed, as one of `rate_limited`, `overloaded`, `timeout`, `context_overflow`, `auth` or `unknown`. The server sends it as JSON (with an HTTP status before the stream starts, as the stream's error text after); the CLI shows it as a toast saying what to do next.
_Avoid_: API error, stream error

## Execution

**Workspace**:
The directory tree the agent may read and change: the CLI's working directory. Every **Tool** path must resolve inside it.
_Avoid_: project root, repo, cwd

**Tool**:
A named, schema-validated capability the agent can invoke, such as reading a file or running a shell command. Tools run in the CLI against the **Workspace**, never on the server.
_Avoid_: function, command, action

**Tool Call**:
One invocation of a **Tool** by the model with concrete input. It ends in an output or an error, recorded as a **Part**.
_Avoid_: function call, tool use

**Edit**:
A change to part of a file: the text the agent names, replaced. It matches exactly, or loosely when only whitespace, indentation or the style of quotes differs, but always in one place only. `multi_edit` makes several to one file, all or none.
_Avoid_: patch (that is `apply_patch`'s format, for several files), replace

**File Read**:
What the agent last read or wrote of a file in a **Session**. An **Edit** needs one that still matches the file on disk, so the agent never changes a file it hasn't seen.
_Avoid_: cache, snapshot (that is a **Checkpoint**)

**Mode**:
A named configuration of the agent that selects its instructions and its allowed **Tools**, such as build (may change the **Workspace**) or plan (read-only).
_Avoid_: persona, profile

**Main Agent**:
The agent the user talks to in a **Session**: a **Mode**, or one from an **Agent File**. Tab steps through them. A **Turn** keeps the one it began with.
_Avoid_: primary agent, parent (that is a **Session**)

**Base Mode**:
The **Mode** that an agent's work counts as, worked out from its **Tools**: plan if plan has all of them, else build. It takes the agent's place when its file is gone.
_Avoid_: agent type, permission level

**Permission**:
Whether a **Tool Call** may run: allow, ask or deny. Decided in the CLI from built-in knowledge of commands, the user's **Permission Rules** and the user's answer. Nothing in the **Workspace** can grant one; an **Agent File** can only narrow it.
_Avoid_: approval, authorization (that is the user's sign-in)

**Permission Rule**:
An effect (allow, ask or deny) for the commands or paths that match a pattern. It holds for every project, one project or one **Session**, and the last one that matches wins.
_Avoid_: policy, grant

**Checkpoint**:
A snapshot of the **Workspace**'s files. The CLI takes one before and one after each tool call that can change files, so `/undo` can put back what a **Turn** changed, `/redo` can take that back, and `/diff` can show it. It holds files only, not commits or installs. A Turn is found by the id of the user's **Message** that started it, for "revert to here".
_Avoid_: backup, save point

**Check**:
A run of one of the project's own lint, typecheck or test commands by the CLI, when the agent stops after a **Turn** that changed files. The line under the reply says how it ended. It runs only if the user allowed it for that **Workspace**.
_Avoid_: verification, test run (the agent's own `bash` calls are not Checks)

**Agent File**:
A Markdown file that defines an agent: its prompt, its **Tools**, its model and its limits. The user's own are in `~/.config/newcode/agents`, a project's in `.newcode/agents`. It can narrow what the agent may do, never widen it.
_Avoid_: persona, profile, custom mode

**Command File**:
A Markdown file whose text becomes the user's **Message** when they type its name after a `/`. It can include their arguments, files of the **Workspace** and what a command prints. Such a command runs before the **Message** is sent, in its **Turn**.
_Avoid_: macro, skill, prompt template

**Trusted File**:
A project's **Agent File** or **Command File** whose exact text the user has read and said yes to. When the text changes, it is no longer one.
_Avoid_: approved, allowed (that is a **Permission**), safe

**Sandbox**:
Where the operating system holds the agent's `bash` commands and the **Checks**: they can write only to the **Workspace**, temporary folders and a cache, can't read secrets, and can't reach other programs or apps. The network is open. A command leaves it only with the user's yes. Not the permission checks, which only read a command before it runs.
_Avoid_: jail, container, permissions

**Diagnostics**:
The type errors in the files an edit changed, or in a project, found by the CLI and given to the agent with the edit's result. Not a **Check**: the project's own commands don't run, and the user isn't asked.
_Avoid_: lint, Check

**Diagnostics Provider**:
Something that finds **Diagnostics** for a language. The CLI asks each in turn until one can tell.
_Avoid_: linter, language server (that is one of them)

**Background Command**:
A command the agent started with `bash` and left running, such as a dev server. It ends when the agent stops it or the CLI closes.
_Avoid_: daemon, job

**Fix Round**:
The **Steps** the agent takes after a failed **Check** was sent back to it, in the same **Turn**. At most two per Turn.
_Avoid_: retry, new Turn

## Billing

**Credit**:
The unit users buy and spend on **Turns**; 1,000 Credits cost $20. A Turn costs what its model calls cost the provider plus our margin, rounded up to whole Credits, charged once when it ends.
_Avoid_: token (tokens are the model provider's unit), point

**Cut-off**:
A reply ended by a limit before the model finished it: the user's balance, or the longest reply the model can write. It ends the **Turn**, and a tool call it broke into is not run.
_Avoid_: truncation, interruption (that is the user pressing Esc)

**Budget**:
The most **Credits** a **Session** may spend, its **Child Sessions** included, before it refuses new **Turns**. Set by the user with `/budget`; there is none by default.
_Avoid_: limit, quota, **Context Budget** (that one counts tokens)

**Usage Record**:
The tokens and provider cost of one request's model calls: a reply, a **Compaction**, a title or a next-prompt suggestion. A **Subagent**'s count toward the **Turn** that started it. A **Turn**'s Credits come from the sum of its Usage Records.
_Avoid_: usage event (that is what Polar receives, one per **Turn**)
