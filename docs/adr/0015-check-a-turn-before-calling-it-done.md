# The CLI checks a Turn's changes before calling it done

**Decided and built 2026-12-13.**

When the agent stops after changing files, the CLI runs the project's own checks itself: lint, typecheck and tests. It asks before the first time in each project. If a check fails, its output goes back to the model and the Turn goes on. When the Turn ends, one line under the reply says what was checked. That line comes from the commands' own results, never from what the model wrote:

```
✓ Checked: bun run typecheck passed · bun run test: 12 passed. No lint command found.
✗ Check failed: bun run test: 2 of 14 failed (new: it passed earlier in this session). 2 fix rounds cost 3 credits.
✗ Check failed: go test ./... failed (may have been failing before this turn).
! Not fully checked: bun run test timed out after 2 minutes, not verified · bun run typecheck passed.
! Not checked: no typecheck, lint or test command found.
! Not checked: checks are off for this project.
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

1. **Did anything change?** The snapshots behind `/undo` (ADR-0014) already show which files a Turn changed, through `bash` too. The check runs only if some did, and not if all of them are `.md` or `.txt` files.
2. **Which commands.** For each changed file the CLI looks for a lint, a typecheck and a test command that fit its language:
   - `package.json` scripts, run with the package manager the lockfile names: `lint`; `typecheck`, `type-check`, `check:types` or `check`; `test`. npm's placeholder test script counts as none.
   - `Makefile` targets: `lint`, `typecheck`, `test`. A target wins over the language's own tool, because it is how the project says to run it.
   - `cargo check` and `cargo test`; `go vet ./...` and `go test ./...`; `pytest`, from the project's virtual environment, `uv` or Poetry if it has one.
   - Scripts and targets are looked for in the Workspace root first, then in the nearest folder above the file. The languages' own tools run in the nearest folder with their manifest.
3. **Permission** comes next: see below.
4. **Running them.** Lint first, because it is the one most likely to change files, then typecheck, then tests. All of them run even if one fails, so the model can fix everything in one go. They run with `CI=1` and no input, which stops most test runners from waiting in watch mode.
5. **A failure goes back to the model**, with the useful part of the output. The model fixes it, or says why it isn't from its change. Then the checks run again, at most twice more, and not if the model changed nothing.
6. **It stays one Turn.** The result is a new kind of Part on the assistant's Message, which the server gives the model as a message of its own. So `/undo` still undoes everything at once. Tested against the AI SDK: the reply goes on under the same id, and the user's message doesn't change.
7. **The result is stored** with the Message, so a reopened Session shows it and the model knows it in the next Turn. This needs a small server route, because a Turn that passes sends no further request.
8. **The prompt changes**, but only when the project's checks are allowed: the model is told that they run when it stops, so it shouldn't run the whole suite itself at the end. Otherwise it keeps today's instruction to verify.

Test counts are read from the output of common runners. If the CLI can't read them, the line says only "passed" or "failed". Three results are neither, and the line says so: no test ran, the command isn't installed, and the time ran out. If a command exits with 0 but its own summary reports failed tests, as `jest || true` does, it counts as failed.

## Decisions

Decided by the user on 2026-12-13.

**Ask first.** A cloned repository's `test` script is untrusted code. The first time in a project, the CLI asks "Run these checks after edits? [Always / Never]" and shows each command with the script behind it. Nothing is preselected, so a stray Enter doesn't approve anything. Esc means not now: nothing runs, and it asks again next time.

- The answer is stored in the user's `~/.config/newcode/config.json`, under the Workspace's path. It is never stored in the repository or read from it.
- It is stored as a Permissions rule: an effect (`allow` or `deny`) and, for `allow`, the exact commands. Permissions (§5.1, item 4) can then read it as one more source and take over changing it. Until then, deleting the project's entry makes the CLI ask again.
- "Always" covers only the commands and script texts that were shown. If one changes, after a `git pull` or because the agent edited `package.json`, the CLI asks again. It can't notice a change in what the command calls: another script, a Makefile target or a file.

**Time limit.** 2 minutes for all checks together, and Esc skips them. A check that runs out of time reads "timed out, not verified", never "failed", and isn't sent to the model.

- The 2 minutes start again after each fix round. Otherwise a 90-second suite could never confirm a fix. The longest wait is then 6 minutes, with Esc at any time.

**Two rounds of fixing.** Their Credits are part of the Turn, so they count toward `/budget`. The line shows what they cost: the growth of the Session's Credits since the first failed check.

- A fix round doesn't start once the Session's Budget is spent. The CLI then offers to raise it, as it does for a new Turn.

**Checks must not change files silently.** Each command is recorded like a tool call, so a `lint --fix` or a snapshot update shows up as changed files. The line names them, the model is told to read them again, and `/undo` covers them.

**Failures from before.** The first result in a Session is the baseline. A later failure is compared with the last result before it:

| Last known result of that command | The line says |
| --- | --- |
| Passed, earlier in the Session | new: it passed earlier in this session |
| Failed, in an earlier Turn | 1 test was already failing; or, without a count, it was already failing before this turn |
| None, or the user ran `/undo` since | may have been failing before this turn |

- It is the last result and not always the first: once a failure is fixed, the same check failing again is new.
- A check that failed before this Turn, with no more failures than then, doesn't start a fix round. Otherwise a repository with one broken test would cost Credits on every Turn. If the output gives no count, the CLI can't tell, so it does start one.
- Old failures are never hidden: the line lists them each time, e.g. "1 of 14 failed (1 test was already failing)".

## What it doesn't cover

- **Whether the checks are any good.** See the Day 4 case above.
- **Failures from before the Session's first check.** That check runs after the agent's first changes, so it can't say whose failure it is. Knowing would mean running everything before the first change too, which doubles the wait.
- **Which test failed.** The baseline compares counts. One test fixed and another broken looks like no change.
- **Changes by `bash` where `/undo` doesn't see them**: without git installed, and in very big folders without git. There, only the file tools count as changes, and the line says that `bash` changes may be unchecked.
- **A Turn that the user stopped, or that a limit cut off.** Nothing runs, and the line says so. That line isn't stored, so it is gone after reopening the Session.
- **What the model writes.** It can still say "All done!" before the checks run. The line below it is the one to trust.

## Consequences

- Turns that change files take longer, by as long as the checks take. The screen shows which one is running.
- The server already charges a Turn when the model stops. If a check then fails and the Turn goes on, the rest is charged as a second event. The total is the same (ADR-0005), but "one event per Turn" no longer always holds.
- The server must be deployed before the CLI that uses this. An older server refuses a history with a Part it doesn't know, and an older CLI can't open a Session that has one.
- A flaky or slow test suite now costs users time and Credits. The time limit and the two rounds bound it.
- The check result goes to the model as a user-role message. The code that shortens a long history takes the last user message for the user's request, so it must tell the two apart, or the real request could be dropped.
- Next-prompt suggestions must wait until the checks are done, or each Turn pays for one too early.
- The eval runner must do exactly the same, or it measures a different product. So the logic is in `newcode-ai/client` (`createTurnChecker`), used by both. To measure it: the same Haiku tasks before and after, comparing pass rate, cost, and Turns that end unchecked, plus one new task where the obvious fix breaks the typecheck (`missing-user`).
- **Measured 2026-12-13** on Haiku 5.5, 20 runs per task and setting (`docs/results.md`): 60 of 60 passed with checks and 36 of 60 without, for $0.0019 against $0.0016 and 12.5 s against 10 s a run. The three tasks were picked because a first attempt usually fails one of their checks, so this shows what the checks catch, not how often that happens. All 24 failures were broken lint rules that the prompt doesn't mention. On the typecheck task both settings passed every time: without the CLI's checks, the model ran the typecheck itself.
