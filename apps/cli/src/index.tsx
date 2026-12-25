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

const renderer = await createCliRenderer({ exitOnCtrlC: false });
createRoot(renderer).render(<App />);
