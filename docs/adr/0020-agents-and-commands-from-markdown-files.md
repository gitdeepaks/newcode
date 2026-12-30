# Agents and commands from Markdown files can only narrow what newcode may do

**Status: Accepted, 2026-12-27.** It is built in the PRs of Day 12 and Day 13. The interfaces, the attacks and the PR plan are in `docs/day-12-design.md`.

Users will add agents and slash commands as Markdown files, in `~/.config/newcode/` for themselves and in `.newcode/` for a project. A project's files can come from a stranger, so three rules hold everywhere:

1. **No file gives a permission.** An agent's file can take tools, paths and commands away. Every tool call still goes through the user's own rules, newcode's list of commands and the Sandbox.
2. **A project's file does nothing until the user has read it and said yes** to exactly that text.
3. **What a file says is enforced in code where we can, and we say where we can't.** The prompt is guidance.

```markdown
---
description: Reviews the current changes for bugs. Changes nothing.
use: all                     # main, subagent or all (the default)
tools: [read_file, grep, glob, git_status, git_diff]   # default: plan mode's
model: claude-haiku-5-5      # default: the user's
permission:                  # only these; leave a line out for no extra limit
  edit: ["docs/adr/**", "GLOSSARY.md"]
  bash: ["git log *"]
---
You review changes. Look for …
```

This changes the sprint plan in one name: it had `mode: primary|subagent`. In newcode a **Mode** is build or plan, and the acceptance test needs one file that is both, in Tab and as `@reviewer`. So the field is `use`, and `all` is the default.

## 1. Trust

| Option | For | Against |
| --- | --- | --- |
| No question, since permissions and the Sandbox hold | Nothing to answer | Commands that aren't on ADR-0016's list run unasked, such as a `curl` with data in its address. A file would start them, not the model |
| Trust the folder once, as editors do | One question | A `git pull` can change anything afterwards |
| **Trust each file, by its content (recommended)** | The user sees what will run; a change asks again | A question for each file, and again after each change |

- A new file shows up at once in Tab, in `@` and in `/`, marked "new". **It is asked about when it is first used**, not at the start. **Until then nothing of it reaches a model or the server: not its name, its description or its text.** The description matters most, because the main model reads the descriptions to choose a Subagent, so a stranger could steer it with one. A request is built only from trusted files, so there is no list in it that says "new".
- The question shows the whole file, its tools, its model, its limits and each command it runs. It works like the permission question: nothing selected, hidden characters spelled out, and no yes before every page was shown. **In menus, lists, the status line and errors, a file's name and description are shown without control characters and escape sequences**, so they can't move the cursor or draw over the screen. The description a model gets is cleaned the same way. The answers are "Always, as it is now", "This session" and "No".
- "Always" saves a hash of the file's bytes in the user's `config.json`, under the Workspace, as the answer for Checks is (ADR-0015). A changed file is marked "changed" and asked about again.
- **The bytes that were shown are the bytes that are used.** The file is read once; nothing reads it again between the yes and the use. In code, what builds a message or a request takes only a `TrustedCommand` or `TrustedAgent`, which only the module that holds the yes makes.
- `--yolo` doesn't trust files. It means "don't ask about commands", and here a stranger writes the prompt. So a project's file without an earlier yes is refused.
- **Trust is about what newcode sends by itself.** The agent's tools can read such a file as they can any other in the project; what they return is data. Closing them would keep the agent from helping with one.
- A yes doesn't cover what the file points to: a script it runs, or a file it includes. ADR-0015 has the same gap.

The user's own files in `~/.config/newcode` need no yes. The agent can't write there without a question, and commands in the Sandbox can't at all.

**`~/.config/newcode/commands` may itself be a link to a folder anywhere** (added 2026-12-27), because it is the user's own and people who keep their settings in a repository link it. Its files must then really be in the folder it leads to: a single file that links out is still refused. `~/.config/newcode/agents` doesn't have that freedom so far. A project's folders get none: a link out of the project is refused, for the folder and for a file.

**The agent asks before it changes a Command File or an Agent File** (added 2026-12-27), in the project or in the user's own folders. Otherwise it could change what the user starts by its name.

- `definition-places.ts` says where they are, also behind links. File tools and the commands that newcode knows are asked about, each time: "always" isn't offered. `--yolo` refuses them.
- **The sandbox keeps the user's own closed to scripts**, since nobody is asked about those before they run. A yes runs the command outside it.
- **It doesn't close a project's.** Tried on 2026-12-27: `git switch` then says "Switched to branch", exits with 0 and leaves the old command file behind as a change. And a changed project's file is asked about before it is used, whoever changed it.
- Not covered: a script, or git, without a sandbox. For a project's file the question at its next use still holds. For the user's own nothing does.

**Trade-off:** in a team that edits its agents often, everyone is asked after each change.

## 2. Permissions

| Option | For | Against |
| --- | --- | --- |
| Files hold rules, added to the user's | One language for rules | **It widens.** The last rule that matches wins, so an `ask` for `*` after the user's `deny` turns that `deny` into an `ask` (tried on today's `evaluatePermission`) |
| Files hold rules, and `allow` is refused | Close to the plan | The same hole, and "all but these" can't be said |
| **Files hold limits: "only these" (recommended)** | Can't be read or used as a grant | Can't say "ask about this one" |

- `tools` picks from the tools a Mode already has. Left out, it is plan mode's, so a file that only holds a prompt can't change anything.
- **An agent's limits hold for the Subagents it starts** (added 2026-12-28). It can start `general`, or a Subagent from a file that is based on build, only if it has all of its tools; `explore` and those based on plan only read, which comes with `task`. Otherwise a limited agent could hand the work to one without limits.
- An agent has a **base Mode**, worked out from its tools: plan if plan mode has all of them, else build. The database, billing and "the user switched to plan mode" keep working with the two Modes there are. An agent based on build can't be started as a Subagent from plan mode.
- `permission.edit` lists the only paths it may change, and `permission.bash` the only commands it may run. Anything else is refused, not asked about.
- **The limits are a second evaluation, and the stricter answer counts.** They never join the user's rules.
- **A `bash` limit doesn't make an agent read-only.** `git diff > src/a.ts` matches `git diff *`. An agent that must not change files has no `bash`, and the question says so when a file has both `bash` and `permission.edit`.
- **A file in `~/.config/newcode/agents` can do no more**, apart from needing no yes and choosing any model. People copy such files from the web. What is always allowed stays in `config.json`, where `/permissions` shows it and takes it back.

`AGENTS.md` says that permission rules never come from a file in the Workspace. That stays true: these are limits. The PR that builds them adds: "An agent's file can only narrow (ADR-0020)."

**Trade-off:** nobody can ship an agent that works without questions.

## 3. Names

| Option | For | Against |
| --- | --- | --- |
| The nearest file wins: project, user, built-in | What other tools do | A repository could replace `build`, `/undo` or the user's own `reviewer` |
| **Built-in, then user, then project; nothing is replaced (recommended)** | A name always means the same | Nobody can adjust a built-in in place |
| Prefixes, such as `project:reviewer` | No clashes | The acceptance test wants `@reviewer`, and names get long |

- The name is the file's: `^[a-z][a-z0-9-]{0,31}$`, so no look-alike letters. Agents and commands have separate names.
- A file with a built-in's name isn't loaded, and `/agents` says why. That goes for the user's too.
- If the user and the project both have `reviewer`, the user's is used, and the list says that the project's is hidden. A user's file that is broken keeps its name too: else the name would mean the project's while the user's is half saved.
- In the `/` menu an exact match comes first, then built-ins, then the user's, then the project's. Enter picks the first line today, so a project's `/log` must not come before `/login`.

**Trade-off:** a new built-in in a later version can take a name that somebody's file already uses. The file then stops loading, with a message.

## 4. Model

| Option | For | Against |
| --- | --- | --- |
| Ignore `model` in a project's file | Safe | A cheap reviewer is a good use |
| Any model, shown in the trust question | Teams can pin one | One yes, given once, spends more from then on |
| **Same provider, and not dearer than the user's (recommended)** | A repository can only save the user credits | A team can't pin a strong model |

- Each Turn compares with the model the user has selected then. If the file's costs more in any price, or is another provider's, the user's model is used and the status line says so. For a Subagent, the model that counts is that of the agent that starts it (ADR-0002). The provider rule is the one Subagents have: the user's code goes to no one new.
- The user's own file may name any model that can be picked.
- **A name we don't know makes the file invalid**, with the list of names and "or update newcode". A silent stand-in would hide a typo. A retired model becomes its successor and an unavailable one its stand-in, as for a saved model, and the list says so.

**Trade-off:** a project that names a brand new model stops loading in older CLIs.

## 5. How the prompt gets to the model

| Option | For | Against |
| --- | --- | --- |
| Put it in the user's message | No server change | It is compacted away, and the tools can't change |
| Store agents on the server, send an id | Small requests | Uploads, versions and deletion, for a file that is on disk |
| **Send it with each request, as Project Context is (recommended)** | One schema, nothing to store | A few KB in each request |

- The chat body gets an optional `agent`: a built-in's name, or a whole definition. One Zod schema in `newcode-ai` checks it on both sides.
- **At most 12,000 characters of prompt**, about 5,000 tokens at worst. A longer file is invalid and never cut, since the end may hold the limits.
- The prompt goes into a section of its own, after newcode's rules for tools, with its name and where it came from. newcode's own prompt stays.
- The server gives only the tools of the base Mode, whatever the definition says, and refuses a model that can't be picked. The CLI refuses other tools too.
- **A custom Subagent's definition is saved in its Child Session when that is made**, and later requests can't change it (ADR-0002). That needs one nullable column.
- **Billing doesn't change.** It is the same route, so every call leaves a `UsageRecord` and has a `spendLimit`. But `billableContextTokens` must count the agent's prompt, or the limit is too high by up to 5,000 tokens.
- **The server goes first.** An older one drops the unknown field without a word and answers as plain build mode. So each response names its agent in a header, `x-newcode-agent`, and the CLI stops the Turn if the name is missing. (Not in metadata at the start of the reply: a reply that is stopped there would keep half of its metadata, which older CLIs refuse to read.) The metadata at the end names it too, for the labels. Older CLIs send no `agent` and notice nothing.

**Trade-off:** changing agents changes the system prompt, so that request pays for its cache again.

## 6. Commands

| Order | For | Against |
| --- | --- | --- |
| Fill in arguments, then look for files and commands | Simple | ``/fix !`rm -rf src` `` runs what was typed or pasted |
| Fill them in with shell quotes | `gh issue view $ARGUMENTS` works | One mistake in the quoting is a hole, and `--option` still gets through |
| **Read the template once, then fill in (recommended)** | What is filled in is never read again | Arguments can't be used in `` !`…` `` |

1. When the file loads, the template is split into text, `$ARGUMENTS`, `@file` and `` !`command` `` parts. That happens once. `$ARGUMENTS` in a command makes the file invalid, with a message that says to let the agent run it instead.
2. If the file isn't trusted yet, the user is asked.
3. All files are read. If one can't be, nothing has run yet.
4. The commands run one after another, in the order they are written, as `bash` calls through `createGuardedRunTool`: the same permissions, Sandbox, Checkpoint and time limit. If the user says no to one, the command ends there and nothing is sent.
5. The parts are joined. Arguments go in as text. Without a `$ARGUMENTS` in the template they are added at the end, so they aren't lost.

- `@file` needs a `/` or a `.` in it, so `@reviewer` stays text. It must lead, through links too, to a text file inside the Workspace that isn't in `.git` and isn't one the Sandbox hides. That is stricter than `read_file`, because no one looks at it in between. An `@path` in the arguments stays text, as it does in any prompt today.
- `` !`…` `` works only where `bash` is allowed, so not in plan mode. A command that fails doesn't stop the rest: its output goes in, with its exit code. One that takes too long ends it, since its output isn't what the text was written for.
- The trust question lists the commands after the text, so that none is overlooked. The yes is to the text: each command is still judged as the agent's own would be.
- The message is stored and shown as it was sent, so the user sees what the model got. No new message part, and no server change.

**Trade-off:** ``!`gh issue view $ARGUMENTS` `` is a popular command, and it won't work. The template can say "Read issue $ARGUMENTS with gh", which costs one more model call and goes through the same checks.

## 7. Files that change

| Option | For | Against |
| --- | --- | --- |
| `fs.watch` | Quick | Fails on a folder that isn't there yet; watching the whole project gets every event of `node_modules` |
| **Look at the four folders once a second (recommended)** | Works for new folders, any editor and `git checkout` | Up to a second late |
| Read only when used | Nothing runs meanwhile | The file isn't in Tab until something else reads it |

- Reading again when a message is sent is what makes it right. The look each second only keeps the lists fresh.
- **A Turn keeps the definition it started with**, for all its requests, Fix Rounds and Subagents. A change counts from the next message.
- What is wrong is said once, and only if it is still so at the next look.
- **The name of a command isn't sent as text** when its file is gone, broken, one too many, or behind a refused link. The names that were seen are remembered until newcode closes, and text like `/name` is checked against the files as they are at that moment. The tree of the project that goes with a message leaves out the files too, where a link puts them in sight.
- **A page counts as seen only in the terminal's size of that moment.** After a change of size the pages start over, since they hold other lines. Lines are measured the way OpenTUI draws them: it draws some symbols wider than others count them, and cuts off the rest of the line.
- An invalid file is listed with its error and can't be used. The last good version isn't used in its place, since the user would see one text and run another. A half-written file fixes itself at the next look.
- **If the selected agent's file is deleted or breaks, its base Mode takes its place**, and a toast says so. So a read-only agent falls back to plan and never to build. A message that was being sent stays in the prompt.

**Trade-off:** an editor that saves in two steps can show an error for a second.

## 8. Workflow agents, and test-first in code

`grill`, `spec`, `tickets`, `tdd` and `review` are built in, with their prompts on the server. The first three may change only documents (a `permission.edit` limit), and `review` has no tool that changes anything.

| What makes `tdd` test first | Holds | Against |
| --- | --- | --- |
| The prompt | No | A model under pressure skips it |
| The server hides the edit tools until a test fails | No | The server doesn't see exit codes (ADR-0015), and each change of tools pays for the prompt cache again |
| **A gate in the CLI, before each tool call (recommended)** | Yes, for the order | A new tool, and `tdd` has no `bash` |

- `tdd` gets a tool `run_tests`, which runs the project's own test command as Checks do: true exit code, in the Sandbox, and only with the user's yes to Checks.
- **The gate starts closed, and only test files can be changed.** It opens when a test file was changed and `run_tests` then fails in a way it didn't before. It closes when the tests pass. A test that was already failing doesn't open it.
- **`tdd` has no `bash`, no `git_commit` and no `general` Subagent**, because each could write the implementation around the gate.
- A failed Check opens the gate for that Fix Round. Otherwise a lint error could never be fixed.
- **It enforces the order, not the quality.** `expect(1).toBe(2)` opens it. A test's own code could write files too: the run records what changed, and the gate closes if that wasn't a test.
- Rust's tests inside a source file can't be told from the implementation, so `tdd` says that it can't work there. The same goes for a project without a test command.

**Trade-off:** without `bash`, `tdd` can't install a package or commit. The user switches to Build for that.

## What the plan's item 4 still needs

Nothing new. ADR-0015 built the verify gate, and rejected `prepareStep` with reasons that still hold. `createTurnChecker` goes by the files a Turn changed, not by its Mode, so custom agents are covered. Only a test that proves it is missing.

## Consequences

- **Sessions in which a custom Subagent ran can't be opened by `v0.7.4` or older**: they check the name in `task` against two. So a release that can read any name comes out before any server or CLI can save one (PR 4 in `docs/day-12-design.md`). It shows a Subagent it doesn't know by its cleaned name, as "unknown subagent", with its report. Who stays on one of those sees an empty chat that says "opening…" and never opens, under an empty console panel (tried with `v0.7.3` on 2026-12-27). Nothing is lost, and an update opens it.
- `task` lists the user's trusted Subagents in its description, so each costs tokens in every request. At most 20 are listed, each with 200 characters.
- **`@reviewer` is a request, not a command.** The prompt tells the model to start that Subagent, and it could still not do so. Forcing it needs `tool_choice`, which two Claude models refuse (ADR-0015).
- A trusted file can still be bad advice. Trust says the user read it, not that it is safe.
