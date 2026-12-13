# The CLI checks a Turn's changes before calling it done

**Proposed 2026-12-13. Not approved, not built.**

When the agent stops after changing files, the CLI runs the project's own checks itself: typecheck, lint and tests. If one fails, its output goes back to the model and the Turn goes on. When the Turn ends, one line under the reply says what was checked. That line comes from the commands' exit codes, never from what the model wrote:

```
✓ Checked: bun run typecheck passed · bun run test: 12 passed. No lint script found.
✗ Check failed: bun run test: 2 of 14 failed. bun run typecheck passed.
! Not checked: no typecheck, lint or test script found.
! Not checked: you skipped the checks.
```

A Turn that changed no files gets no line.

**"Passed" means that the command passed, not that the change is right.** On Day 4 an agent truthfully reported a passing `bun test` over a broken file, because no test loaded it and the project had no typecheck script. That is why the line also names what is missing.

## What happens today

The system prompt asks the model to verify, and nothing looks at whether it did. From the 87 eval tasks saved on this machine in which the agent changed files:

- **At least 7 ended with a change that nothing checked.** 4 of those 7 were wrong, and two of their replies began "Perfect! I've successfully…". All 7 were on models we have since replaced. On today's models, 0 of 23 are certain, but for 8 the saved commands are cut too short to tell.
- **20 of 152 checks lost their exit code in a pipe**, mostly `bun test | tail`. The shell then returns the exit code of `tail`, which is 0. One run printed `bun exit $?` after such a pipe, so it would have shown 0 for failing tests too.

Today's models usually do check. What is missing is a result the user can trust.

## Considered Options

| | CLI runs the checks (chosen) | Read the model's own commands | Server makes the model run them | Firmer prompt |
| --- | --- | --- | --- | --- |
| Always runs after changes | Yes | No | Only if the model complies | No |
| True exit code | Yes | Not through a pipe | Not through a pipe | No |
| Costs model tokens when all is well | No | No | Yes, a call each Turn | No |
| Extra waiting | The checks' own time | None | The checks' own time, and a model call | None |

- **Reading the model's commands** is free, but it would need to understand every shell command, and would report the hidden failures above as passes.
- **Making the model run them from the server** (`prepareStep`, as the sprint plan proposed): the server sees neither the files nor exit codes. The way to force a tool, `tool_choice`, is also refused by Claude Sonnet 5.5 and Opus 5.5.
- **A tool the model must call to finish** has the same weakness as the prompt: it can stop without calling it.

## How it works

1. **Did anything change?** The snapshots behind `/undo` (ADR-0014) already show which files a Turn changed, through `bash` too. The check runs only if some did.
2. **Which commands.** The CLI looks for a typecheck, a lint and a test command:
   - `package.json` scripts: `typecheck` (or `type-check`, `check:types`, `check`), `lint` and `test`, run with the package manager the lockfile names. npm's placeholder test script counts as none.
   - `cargo check` and `cargo test` with a `Cargo.toml`; `go vet ./...` and `go test ./...` with a `go.mod`.
   - It looks in the Workspace root first, then in the nearest folder above the changed files.
3. **Running them.** One after the other, all of them even if the first fails, so the model can fix everything in one go. They run with `CI=1` and no input, which stops test runners from waiting in watch mode. Files they write are recorded like a tool call's, so `/undo` covers them.
4. **A failure goes back to the model**, with the end of the output. The model fixes it, or says why it isn't from its change. Then the checks run again, at most twice more. They don't run again if the model changed nothing.
5. **It stays one Turn.** The result is a new kind of Part on the assistant's Message, which the server gives the model as a message of its own. So `/undo` still undoes everything at once. Tested against the AI SDK: the reply goes on under the same id, and the user's message doesn't change.
6. **The result is stored** with the Message, so a reopened Session shows it and the model knows it in the next Turn. This needs a small server route, because a Turn that passes sends no further request.
7. **The prompt changes.** The model is told that these checks run when it stops, so it shouldn't run the whole suite itself at the end. It can still run single tests while it works.

Test counts are read from the output of common runners. If the CLI can't read them, the line says only "passed" or "failed". A run in which no test ran says so, because `bun test` also succeeds when every test is skipped.

## Decisions to approve

1. **Checks run by themselves, without asking**, after every Turn that changed files. Until Permissions is built, that is no wider than today, when the agent runs any `bash` command unasked. After that, these commands go through the same rules.
   - *Not* after changes to only `.md` and `.txt` files. The line then says "Not checked: only text files changed."
2. **At most 2 minutes for all checks together**, and Esc skips them. In this repository they take about 34 s: 8 s typecheck, under 1 s lint, 26 s tests. Whatever didn't finish is named as not checked.
3. **Two rounds of fixing.** Each costs the user Credits, like any other model call. After that the Turn ends and the line says what still fails.
4. **No settings in the first version.** A project whose checks have other names gets "No test script found". A `checks` list in `newcode.json` can come with Permissions, which decides what a repository's own file may allow.

## What it doesn't cover

- **Whether the checks are any good.** See the Day 4 case above.
- **Failures that were there before the Turn.** The CLI can't tell them apart without running everything before the first change too, which would double the wait. The model sees the failure and can say so, but the line still says "failed".
- **Changes by `bash` where `/undo` doesn't see them**: without git installed, and in very big folders without git. There, only the file tools count as changes, and the line says that `bash` changes may be unchecked.
- **A Turn that the user stopped, or that a limit cut off.** Nothing runs, and the line says so.
- **What the model writes.** It can still say "All done!" before the checks run. The line below it is the one to trust.

## Consequences

- Turns that change files take longer, by as long as the checks take. The screen shows which one is running.
- The server already charges a Turn when the model stops. If a check then fails and the Turn goes on, the rest is charged as a second event. The total is the same (ADR-0005), but "one event per Turn" no longer always holds.
- The server must be deployed before the CLI that uses this. An older server ignores the new Part, so the model would never hear of the failure.
- A flaky or slow test suite now costs users time and Credits. The two limits above bound it.
- The eval runner must do exactly the same, or it measures a different product. So the logic goes in `newcode-ai/client`, used by both. To measure it: the same Haiku tasks before and after, comparing pass rate, cost, and Turns that end unchecked, plus one new task where the obvious fix breaks the typecheck.
