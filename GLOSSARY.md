# newcode

newcode is a terminal coding agent: the agent's reasoning runs on the newcode server, while its tools act on the user's machine. This glossary fixes the words we use for that.

## Conversation

**Session**:
A persisted conversation between one user and the agent, made of ordered **Messages**. A Session belongs to exactly one user.
_Avoid_: chat, thread, conversation

**Message**:
One user or assistant entry in a **Session**, made of ordered **Parts**.
_Avoid_: chat message, entry

**Part**:
A typed piece of a **Message**: text, reasoning, or a **Tool Call** with its result.
_Avoid_: chunk, block

**Turn**:
Everything from one user **Message** until the agent stops and waits for the user again. A Turn spans one or more **Steps**.
_Avoid_: request, generation, completion

**Step**:
One model call within a **Turn**, ending either with text or with **Tool Calls** for the CLI to run.
_Avoid_: iteration, round, round-trip

**Model Context**:
The messages actually sent to the model for one **Step**: the system prompt, the first user **Message** and the current **Turn** in full, with older **Tool Call** outputs replaced by `[output pruned]` once the history passes the model's token budget. Built by `buildModelContext`; the stored **Session** history is never changed.
_Avoid_: context window (that is the model's limit), history

**Project Context**:
What the CLI tells the model about the **Workspace** at the start of a **Session**: the instruction files that apply (`AGENTS.md` or `CLAUDE.md` from the git root down to the **Workspace**, `.newcode/instructions.md`, and the user's own file) and an environment block (directory, OS, shell, date, git branch, directory tree). Collected by `discoverProjectContext`, sent with every chat request, and rendered into the system prompt.
_Avoid_: rules, memory, system prompt (the prompt includes it)

**Chat Error**:
Why a **Turn** failed, as one of `rate_limited`, `overloaded`, `context_overflow`, `auth` or `unknown`. The server sends it as JSON (with an HTTP status before the stream starts, as the stream's error text after); the CLI shows it as a toast saying what to do next.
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

**Mode**:
A named configuration of the agent that selects its instructions and its allowed **Tools**, such as build (may change the **Workspace**) or plan (read-only).
_Avoid_: persona, profile

**Checkpoint**:
A snapshot of the **Workspace** taken before the agent changes it, so the change can be undone. (Planned for sprint Day 7.)
_Avoid_: backup, save point

## Billing

**Credit**:
The unit users buy and spend on **Turns**; 1,000 Credits cost $20.
_Avoid_: token (tokens are the model provider's unit), point
