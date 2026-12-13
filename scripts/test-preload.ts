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
