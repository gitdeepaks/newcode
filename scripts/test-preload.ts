import { afterAll } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Bun loads the root `.env` into tests too. Without the real database's URL,
// a test can only reach the in-memory one from `@newcode/db/testing`.
delete process.env.DATABASE_URL;

// Git gives a hook variables that outrank the working directory, so under
// `git commit -a` a test's git would work on the commit being made. This
// covers code that spawns with `env: process.env`, like the agent's git tools.
// A test that spawns git itself must pass `withoutGitEnv()`: by default Bun
// hands a child the environment this process started with, not this one.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) {
    delete process.env[name];
  }
}

// The user's own git config can sign commits, which needs their key, or name
// hooks. An empty home has neither, and keeps tests out of their real one.
const home = mkdtempSync(path.join(realpathSync(tmpdir()), "newcode-home-"));
process.env.HOME = home;
delete process.env.XDG_CONFIG_HOME;
afterAll(() => rmSync(home, { recursive: true, force: true }));
