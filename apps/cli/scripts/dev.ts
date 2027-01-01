/**
 * Starts the CLI from source with only its own settings from the root `.env`.
 * The rest of that file is the server's, secrets included, and what the CLI
 * has in its environment is a step away from the agent.
 */
import { parseEnv } from "node:util";

const CLI_SETTINGS = [
  "SERVER_URL",
  "CLERK_FRONTEND_API",
  "CLERK_OAUTH_CLIENT_ID",
  "CLERK_OAUTH_REDIRECT_URI",
];

const file = Bun.file(new URL("../../../.env", import.meta.url));
const settings = (await file.exists()) ? parseEnv(await file.text()) : {};

// `bun run` in the repository root has loaded the file already.
const env = { ...process.env };
for (const name of Object.keys(settings)) {
  if (!CLI_SETTINGS.includes(name)) {
    delete env[name];
  }
}
for (const name of CLI_SETTINGS) {
  env[name] ??= settings[name];
}

const args = process.argv.slice(2);
const watch = args[0] === "--watch" ? ["--watch"] : [];
const cli = Bun.spawn(
  [
    process.execPath,
    "--no-env-file",
    "--preload=./src/start.ts",
    ...watch,
    "src/index.tsx",
    ...args.slice(watch.length),
  ],
  { env, stdin: "inherit", stdout: "inherit", stderr: "inherit" },
);
process.exitCode = await cli.exited;
