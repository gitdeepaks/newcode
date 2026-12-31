import { missingEnv, missingEnvNote, shellEnv } from "../permissions/shell-env";
import {
  type ProcessGroup,
  readOutput,
  startProcessGroup,
} from "../processes/process-group";
import type { Sandbox } from "../sandbox/sandbox";
import { plainText } from "./read-output";

/** Memory for one command's output. The start and the end are kept. */
const MAX_HEAD_CHARS = 200_000;
const MAX_TAIL_CHARS = 800_000;

export type CommandEnd =
  | {
      ended: "exited";
      exitCode: number;
      output: string;
      /** Variables kept from it that it seems to miss; see `missingEnv`. */
      missing: string[] | null;
    }
  | { ended: "timed-out" }
  | { ended: "skipped" }
  | { ended: "not-installed" };

/**
 * Runs a command in a process group of its own, so that stopping it also
 * stops the test workers and servers it started. It gets no input.
 */
export async function runCommand({
  argv,
  cwd,
  timeoutMs,
  signal,
  passEnv = [],
  sandbox,
}: {
  argv: readonly string[];
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** Variables of the user's environment it may see, by name. */
  passEnv?: readonly string[];
  /** Where it runs (ADR-0017). */
  sandbox: Sandbox;
}): Promise<CommandEnd> {
  if (signal.aborted) {
    return { ended: "skipped" };
  }
  const proc = await start(argv, cwd, passEnv, sandbox);
  if (proc === null) {
    return { ended: "not-installed" };
  }

  let stopped: "timed-out" | "skipped" | null = null;
  function stop(why: "timed-out" | "skipped") {
    stopped ??= why;
    proc?.stop();
  }
  const timer = setTimeout(() => stop("timed-out"), timeoutMs);
  const onAbort = () => stop("skipped");
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) {
    // While it was being started.
    onAbort();
  }

  const output = createOutput();
  const reading = readOutput(proc, output.add);
  try {
    const exitCode = await reading.finished;
    if (stopped !== null) {
      return { ended: stopped };
    }
    if (exitCode === 127) {
      return { ended: "not-installed" };
    }
    const text = plainText(output.text());
    const missing =
      exitCode === 0 ? null : missingEnv({ output: text, exitCode }, passEnv);
    return {
      ended: "exited",
      exitCode,
      output: missing === null ? text : `${text}\n${missingEnvNote(missing)}`,
      missing,
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    proc.kill();
    await reading.close();
  }
}

/** Null when there is no such program. */
async function start(
  argv: readonly string[],
  cwd: string,
  passEnv: readonly string[],
  sandbox: Sandbox,
): Promise<ProcessGroup | null> {
  // Runners that would wait for a key, or write new snapshots, don't in CI.
  const env: Record<string, string | undefined> = {
    ...shellEnv(passEnv),
    CI: "1",
    NO_COLOR: "1",
    // Node warns when both are set.
    FORCE_COLOR: undefined,
  };
  const [program] = argv;
  if (program === undefined) {
    return null;
  }
  // In the sandbox the program is `sandbox-exec`, which is always there.
  const { PATH } = env;
  const where = PATH === undefined ? { cwd } : { PATH, cwd };
  if (sandbox.isOn && Bun.which(program, where) === null) {
    return null;
  }
  const run = sandbox.isOn
    ? await sandbox.wrap(argv, env)
    : { argv: [...argv], env };
  try {
    return startProcessGroup({ ...run, cwd });
  } catch {
    return null;
  }
}

/** Collects both streams in the order they arrive. */
function createOutput() {
  let head = "";
  let tail = "";
  let isCut = false;
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };

  function add(chunk: Uint8Array, stream: "stdout" | "stderr") {
    const text = decoders[stream].decode(chunk, { stream: true });
    const room = MAX_HEAD_CHARS - head.length;
    head += text.slice(0, room);
    tail += text.slice(room);
    if (tail.length > 2 * MAX_TAIL_CHARS) {
      tail = tail.slice(-MAX_TAIL_CHARS);
      isCut = true;
    }
  }

  return {
    add,
    text: () => `${head}${isCut ? "\n…\n" : ""}${tail}`,
  };
}
