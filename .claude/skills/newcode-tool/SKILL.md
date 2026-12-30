---
name: newcode-tool
description: Add or change an agent tool in newcode (`packages/ai/src/tools`): its spec, runner, permissions, /undo record and CLI display. Use when a tool is added, its input or output changes, or a tool is given to only some models.
---

A tool is declared on the server and runs in the CLI (ADR-0001), so one tool touches both, and the server ships first. Work through the steps in order. The compiler enforces some of them (marked _typed_); the rest fail silently, so they're the ones to be relentless about.

## Steps

1. **Spec** in `packages/ai/src/tools/specs.ts`: description, `inputSchema`, `outputSchema`, and `toModelOutput` when the model should read less than the screen shows (a diff for the user, counts for the model). Done when `toolSpecs` has the entry.
2. **Runner**: in `runners.ts`, or its own file beside it as `edit-tools.ts` and `git-tools.ts` are. A tool that changes files does it only through `changeFile`/`replaceFile` (`file-writes.ts`), checks `options.reads` before it changes a file, and calls `reads.saw` after (ADR-0018). Done when a test in `packages/ai/src/client.test.ts` runs it through `createRunTool` on a real temp dir.
3. **Registry** (_typed_): `registry.ts` has the tool and its handler.
4. **/undo record** (_typed_): `checkpoints/tool-files.ts` says which files it can change; "none" only if it truly changes none. Done when `checkpoints.test.ts` undoes it, if it changes files.
5. **Repeats** (_typed_): `COMPARED` in `repeated-calls.ts` says what of the tool's result has to be the same again for a call to be a repeat. Leave out what differs each time and says nothing, such as a duration; `null` if the tool is there to look again.
6. **Permission**: `permissions/evaluate.ts` allows any tool it doesn't recognise. A tool that changes files or runs commands must be judged as the existing tool it acts like: `multi_edit` as `edit_file`; `apply_patch` as one file tool per file; `git_commit` as its `bash` command. A tool that shows a file's content is judged as `read_file` too, or leaves out what `options.isKeptBack` says and names it. Done when `evaluate.test.ts` has a case where a rule that asks about the tool it acts like also asks about it.
7. **Modes and models**: the mode's `allowedTools` in `modes/index.ts`. A tool for only some models gets a flag under `capabilities` in `models.ts`, which `toolsFor` filters on. Update the rules in `instructions.ts` that name tools, and review the `instructions.test.ts` snapshots line by line.
8. **CLI display**: an action and a result line in `apps/cli/src/lib/tool-summary.ts`. A tool that changes files also goes in `FILE_CHANGING_TOOLS` in `lib/reply-cut-off.ts`, and in `changesOf` in `components/chat/tool-diff.tsx` if its output has a diff.
9. **Prompt size**: tool definitions go out with every request. Run `bun run eval --task whitespace-edit --no-append` on the cheap default model and compare request 1's input tokens with the last row in `docs/results.md`. When the base prompt outgrows `BASE_PROMPT_TOKENS` (`context/budget.ts`), raise it, along with the numbers `budget.test.ts` and `apps/server/src/routes/chat.test.ts` pin.

The tool is done when `bun run verify` passes, and a test in `apps/cli/src/screens/chat-screen.test.ts` sends the tool call to the real app and checks the files on disk and the result the model gets back.

## Gotchas

- **Stored outputs are validated on load** against the current `outputSchema` (`validateUIMessages`). A field added to an existing tool's output is optional, or every session that used the tool stops loading.
- **The server ships first**: it declares the tools, so a CLI with a tool the server doesn't know gets no calls for it, and a removed tool must leave the CLI after the server.
- **The evals** send tool results through `modelOutputOf`, so the model sees what it sees in the CLI. A tool with model-specific text needs nothing extra there.
- **Tests that edit** read the file first, or the edit is refused.
