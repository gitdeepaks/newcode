# Type check each edit, with `bun check` first

**Decided and built 2026-12-19 (Day 9).**

After `edit_file`, `multi_edit`, `write_file` or `apply_patch` changes a TypeScript or JavaScript file, the tool's result lists the type errors now in that file (at most 20). The model sees them in its next step, without a prompt or a test run:

```
After this edit, here: 1 type error:
src/receipt.ts:9:22 TS2345 Argument of type 'Item[]' is not assignable to …
```

The errors come from the first **Diagnostics Provider** that can tell:

1. **`bun check`**, the type checker in Bun 1.5 and newer, run by the Bun that runs newcode.
2. **`typescript-language-server`**, if the project or the user has it. It is asked when `bun check` can't tell: on an older Bun, or when `tsconfig.json` has options that TypeScript 7 removed, such as `baseUrl`.

The plan for Day 9 had only the second.

## Why

- **Speed.** An edit waits at most 1.5 s. On `packages/ai`, `bun check` takes about 0.1 s every time. The language server takes 1.8 s for its first answer and 0.5 s after a change.
- **Nothing to install.** Few projects have `typescript-language-server` in their packages, and newcode installs nothing in them.
- **It runs none of the project's code.** The language server loads the project's own `typescript` and the plugins `tsconfig.json` names. A cloned repository controls both.

## How

- `bun check` always gets `--no-script`. Without it, a `check` script, a `check.ts` or a program named `check` in the project would run instead. It also gets `--incremental false --composite false`, or it can leave a `.tsbuildinfo` file in the project.
- A project with TypeScript 5 is checked with that version's defaults (`strict` off, every `@types` package loaded) for the options its config doesn't set. With the defaults of TypeScript 7, correct code gets errors like "Cannot find name 'process'".
- The language server starts only in the **Sandbox**, and only if the user allowed the project's **Checks**. It starts at the first question and runs until the CLI closes.
- The wait comes after the **Checkpoint**, so a file the user saves meanwhile isn't recorded as the agent's.
- If no answer comes in time, the result says nothing about errors. After three misses in a row, edits in that project stop waiting.
- The `diagnostics` tool checks a file or a whole project on demand, and says why when it can't.

## Considered Options

| | `bun check`, then the language server (chosen) | Language server only (the plan) | The project's own typecheck script |
| --- | --- | --- | --- |
| Wait after an edit | About 0.1 s | 0.5 s, and 1.8 s the first time | Seconds to minutes |
| Works in a project as it is | With a `tsconfig.json` and Bun 1.5 | Only where it is installed | Where there is a script |
| Runs project code | No | Yes | Yes |
| Same answer as the project's `tsc` | Nearly: TypeScript 7's checker | Yes | Yes |

**Checks** (ADR-0015) still run the project's own script when the agent stops, so a difference between the two checkers shows there.

## Consequences

- Users with a Bun older than 1.5 and no language server get no errors after an edit, as before. newcode still runs on Bun 1.4.0 (1.3.3 until `v0.9.2`), and CI runs the tools and the built CLI on it.
- Only TypeScript and JavaScript are covered. Another language needs another provider.
- A file is checked by itself, so errors an edit causes in other files don't show until `diagnostics` or a Check looks at them.

## Commands left running

Also from Day 9: `bash` with `runInBackground` leaves a command running, and `bash_output` reads or stops it.

- It is asked about and held in the Sandbox as any other command. All of them end when the CLI closes.
- After a crash or a `kill -9`, the next start of newcode stops what was left. While commands run, the CLI keeps a record of them in `~/.local/share/newcode/processes`, one file per CLI, which commands in the Sandbox can't write. It names processes by number and start time, because the system uses numbers again: a group is stopped only if one of its recorded processes is still in it, and only if the CLI that wrote the record is gone. If that can't be told, nothing is stopped. Windows isn't covered.
- **`/undo` doesn't cover what such a command writes after its call has returned.** A file it changed later counts as changed by someone else, so `/undo` leaves it alone unless the user confirms.
