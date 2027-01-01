import { missingEnv, missingEnvNote, shellEnv } from "../permissions/shell-env";
import { outsideProgram } from "../processes/outside-program";
import { readOutput, startProcessGroup } from "../processes/process-group";
import { sandboxNote } from "../sandbox/sandbox";
import type { BackgroundCommands } from "./background-commands";
import type { ToolOptions } from "./definition";
import { gitToolNote } from "./git-tools";
import { collectOutput } from "./long-output";
import type {
  BashInput,
  BashOutput,
  BashOutputInput,
  BashOutputOutput,
} from "./specs";

const DEFAULT_TIMEOUT_MS = 60_000;

/** How long to watch a background command for failing at once. */
const BACKGROUND_START_MS = 1_000;

const STOPPED_NOTE =
  "newcode: the user stopped this command before it ended. This is its output up to then.";

export async function bash(
  workspaceRoot: string,
  input: BashInput,
  options: ToolOptions = {},
): Promise<BashOutput> {
  const { passEnv = [], sandbox, signal, onOutput, background } = options;
  const command = ["bash", "-c", input.command];
  const env = shellEnv(passEnv);
  const run = {
    ...(sandbox?.isOn
      ? await sandbox.wrap(command, env, {
          keepsRunning: input.runInBackground === true,
        })
      : asItIs(command, env, sandbox)),
    cwd: workspaceRoot,
  };
  if (input.runInBackground === true) {
    return runInBackground(input, run, background, options);
  }

  const group = startProcessGroup(run);
  let ended: "by itself" | "timed out" | "stopped" = "by itself";
  function stop(why: "timed out" | "stopped") {
    if (ended === "by itself") {
      ended = why;
      group.stop();
    }
  }
  const timer = setTimeout(
    () => stop("timed out"),
    input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const onAbort = () => stop("stopped");
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted === true) {
    onAbort();
  }

  const output = collectOutput();
  const shown = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  const reading = readOutput(group, (chunk, stream) => {
    output.add(chunk, stream);
    onOutput?.(shown[stream].decode(chunk, { stream: true }));
  });
  try {
    const exitCode = await reading.finished;
    const stdout = output.text("stdout");
    const stderr = output.text("stderr");
    // Read again: `stop` changes it while the command runs.
    const how: string = ended;
    const { notes, missing } = explain(
      input.command,
      { output: `${stdout}\n${stderr}`, exitCode },
      options,
    );
    return {
      stdout,
      stderr: withNotes(stderr, [
        ...(how === "stopped" ? [STOPPED_NOTE] : []),
        ...notes,
      ]),
      exitCode,
      truncated: output.isCut(),
      timedOut: how === "timed out",
      ...(how === "stopped" ? { stopped: true } : {}),
      ...(missing === null ? {} : { missingEnv: missing }),
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    // What a command leaves running on purpose goes on, unless it was stopped.
    if (ended === "by itself") {
      group.release();
    } else {
      group.kill();
    }
    await reading.close();
    output.close();
  }
}

/**
 * For a command without a sandbox. One that was let out of it was asked about
 * by the names in it, so those don't mean programs that a command in the
 * sandbox could have made. Where there is none, all commands run like this, and
 * find the project's own programs as the user does.
 */
function asItIs(
  command: readonly string[],
  env: Record<string, string | undefined>,
  sandbox: ToolOptions["sandbox"],
): ReturnType<typeof outsideProgram> {
  const started = outsideProgram(command, env);
  return sandbox?.isOn === false && sandbox.isLetOut
    ? started
    : { argv: started.argv, env };
}

async function runInBackground(
  input: BashInput,
  run: Parameters<BackgroundCommands["start"]>[0],
  background: BackgroundCommands | undefined,
  options: ToolOptions,
): Promise<BashOutput> {
  if (background === undefined) {
    throw new Error("Background commands aren't available here.");
  }
  const id = background.start(run);
  const { output, exitCode, truncated } = await background.waitForEnd(id, {
    waitMs: BACKGROUND_START_MS,
    signal: options.signal,
  });
  if (exitCode === null) {
    return {
      stdout: output,
      stderr: "",
      exitCode,
      truncated,
      timedOut: false,
      backgroundId: id,
    };
  }
  const { notes, missing } = explain(
    input.command,
    { output, exitCode },
    options,
  );
  return {
    stdout: output,
    stderr: withNotes("", notes),
    exitCode,
    truncated,
    timedOut: false,
    ...(missing === null ? {} : { missingEnv: missing }),
  };
}

/** Reads, or stops, a command that `bash` left running. */
export async function bashOutput(
  _workspaceRoot: string,
  input: BashOutputInput,
  { background, signal }: ToolOptions = {},
): Promise<BashOutputOutput> {
  if (background === undefined) {
    throw new Error("Background commands aren't available here.");
  }
  return input.stop === true
    ? background.stop(input.id)
    : background.read(input.id, { waitMs: input.waitMs ?? 0, signal });
}

/** Why newcode itself may have made a command fail, for the model. */
function explain(
  command: string,
  { output, exitCode }: { output: string; exitCode: number },
  { passEnv = [], sandbox }: ToolOptions,
): { notes: string[]; missing: string[] | null } {
  const missing = missingEnv({ command, output, exitCode }, passEnv);
  const blocked =
    sandbox?.isOn && exitCode !== 0
      ? (gitToolNote(command) ?? sandboxNote(output))
      : null;
  return {
    missing,
    notes: [missing === null ? null : missingEnvNote(missing), blocked].filter(
      (note) => note !== null,
    ),
  };
}

function withNotes(stderr: string, notes: readonly string[]): string {
  return [stderr, ...notes].join("\n");
}
