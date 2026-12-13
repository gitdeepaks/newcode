/**
 * `env` without git's own variables, for a git command meant for the repo it
 * runs in.
 *
 * Git sets some of them for hooks, and they outrank the working directory:
 * under `git commit -a`, GIT_INDEX_FILE names the index of the commit being
 * made, so `git add` in any other repo would overwrite it. Pass the result to
 * every spawn: a Bun child process otherwise gets the environment this
 * process started with, whatever has been deleted from `process.env` since.
 */
export function withoutGitEnv(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("GIT_")),
  );
}
