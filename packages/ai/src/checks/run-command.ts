import { missingEnv, missingEnvNote, shellEnv } from "../permissions/shell-env";
import type { Sandbox } from "../sandbox/sandbox";
import { plainText } from "./read-output";

/** Memory for one command's output. The start and the end are kept. */
const MAX_HEAD_CHARS = 200_000;
const MAX_TAIL_CHARS = 800_000;

/** How long a command gets to end by itself once it is told to. */
const KILL_AFTER_MS = 1_000;
/** How long to wait for output after a command has ended. */
const LAST_OUTPUT_MS = 500;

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

/** Commands still running, so none outlives the CLI. */
const running = new Set<number>();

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
  const proc = start(argv, cwd, passEnv, sandbox);
  if (proc === null) {
    return { ended: "not-installed" };
  }
  if (running.size === 0) {
    process.once("exit", killAll);
  }
  running.add(proc.pid);

  let stopped: "timed-out" | "skipped" | null = null;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  function stop(why: "timed-out" | "skipped") {
    if (stopped === null) {
      stopped = why;
      signalGroup(proc?.pid, "SIGTERM");
      killTimer = setTimeout(
        () => signalGroup(proc?.pid, "SIGKILL"),
        KILL_AFTER_MS,
      );
    }
  }
  const timer = setTimeout(() => stop("timed-out"), timeoutMs);
  const onAbort = () => stop("skipped");
  signal.addEventListener("abort", onAbort, { once: true });

  const output = createOutput();
  const readers = [proc.stdout.getReader(), proc.stderr.getReader()];
  const reading = Promise.all(readers.map((reader) => output.readAll(reader)));
  try {
    const exitCode = await proc.exited;
    // Something it left running can hold the output open for ever.
    await Promise.race([reading, Bun.sleep(LAST_OUTPUT_MS)]);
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
    clearTimeout(killTimer);
    signal.removeEventListener("abort", onAbort);
    signalGroup(proc.pid, "SIGKILL");
    running.delete(proc.pid);
    if (running.size === 0) {
      process.off("exit", killAll);
    }
    await Promise.all(readers.map((reader) => reader.cancel().catch(() => {})));
  }
}

/** Null when there is no such program. */
function start(
  argv: readonly string[],
  cwd: string,
  passEnv: readonly string[],
  sandbox: Sandbox,
) {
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
  const run = sandbox.isOn ? sandbox.wrap(argv, env) : { argv: [...argv], env };
  try {
    return Bun.spawn(run.argv, {
      cwd,
      env: run.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
  } catch {
    return null;
  }
}

function signalGroup(pid: number | undefined, name: "SIGTERM" | "SIGKILL") {
  if (pid === undefined) {
    return;
  }
  try {
    // Windows has no process groups.
    process.kill(process.platform === "win32" ? pid : -pid, name);
  } catch {
    // It has ended.
  }
}

function killAll() {
  for (const pid of running) {
    signalGroup(pid, "SIGKILL");
  }
}

/** Collects both streams in the order they arrive. */
function createOutput() {
  let head = "";
  let tail = "";
  let isCut = false;

  function add(text: string) {
    const room = MAX_HEAD_CHARS - head.length;
    head += text.slice(0, room);
    tail += text.slice(room);
    if (tail.length > 2 * MAX_TAIL_CHARS) {
      tail = tail.slice(-MAX_TAIL_CHARS);
      isCut = true;
    }
  }

  return {
    async readAll(reader: {
      read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
    }) {
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            return;
          }
          add(decoder.decode(value, { stream: true }));
        }
      } catch {
        // Cancelled, or the command was killed.
      }
    },
    text: () => `${head}${isCut ? "\n…\n" : ""}${tail}`,
  };
}
