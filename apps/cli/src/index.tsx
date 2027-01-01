import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { App } from "./app";
import { cliOptions, USAGE, VERSION } from "./lib/cli-options";

if (cliOptions.problem !== null) {
  console.error(`${cliOptions.problem}\n\n${USAGE}`);
  process.exit(1);
}
if (cliOptions.help) {
  console.log(USAGE);
  process.exit(0);
}

if (cliOptions.version) {
  console.log(VERSION);
  process.exit(0);
}

// In a pipe or a script it would draw its screen into that, and wait for keys
// that never come.
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error(
    "newcode needs a terminal. It can't read from a pipe or write to a file.",
  );
  process.exit(1);
}

const renderer = await createCliRenderer({ exitOnCtrlC: false });
createRoot(renderer).render(<App />);
