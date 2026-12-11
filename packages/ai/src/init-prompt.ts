import type { Mode } from "./modes";

/** The mode `/init` runs in: it has to write AGENTS.md. */
export const INIT_MODE: Mode = "build";

/** What `/init` asks the agent to do. */
export const INIT_PROMPT = `Create or update AGENTS.md at the root of this repository: instructions for coding agents working here.

First explore the repository. Find:
- the package manager, and the commands to install, build, typecheck, lint and test, including how to run a single test;
- the layout: apps, packages and the boundaries between them;
- conventions the code and config actually follow: file naming, imports, formatting, error handling, test placement;
- anything a new contributor would get wrong without being told.

Read any existing AGENTS.md, CLAUDE.md, .cursorrules, .github/copilot-instructions.md and CONTRIBUTING.md, and keep what is still accurate. If AGENTS.md exists, improve it in place rather than rewriting it. If only CLAUDE.md exists, create AGENTS.md from it and leave CLAUDE.md alone.

Write short, specific Markdown, roughly 20 to 80 lines: commands in backticks, real paths, no generic advice such as "write clean code". Don't invent commands; only list ones you found in the repository's scripts or config.

When you are done, summarise what AGENTS.md now covers.`;
