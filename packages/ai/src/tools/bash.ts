import { missingEnv, missingEnvNote, shellEnv } from "../permissions/shell-env";
import { readOutput, startProcessGroup } from "../processes/process-group";
import { sandboxNote } from "../sandbox/sandbox";
import type { BackgroundCommands } from "./background-commands";
import type { ToolOptions } from "./definition";
import { gitToolNote } from "./git-tools";
import type {
  BashInput,
  BashOutput,
  BashOutputInput,
  BashOutputOutput,
} from "./specs";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_BYTES = 64 * 1024;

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
    ...(sandbox?.isOn ? sandbox.wrap(command, env) : { argv: command, env }),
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

  const kept = { stdout: keepStart(), stderr: keepStart() };
  const shown = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  const reading = readOutput(group, (chunk, stream) => {
    kept[stream].add(chunk);
    onOutput?.(shown[stream].decode(chunk, { stream: true }));
  });
  try {
    const exitCode = await reading.finished;
    const stdout = kept.stdout.text();
    const stderr = kept.stderr.text();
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
      truncated: kept.stdout.isCut() || kept.stderr.isCut(),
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
  }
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

/** Keeps the first `MAX_BYTES` of a stream, however much comes. */
function keepStart() {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let isCut = false;
  return {
    add(chunk: Uint8Array) {
      const room = MAX_BYTES - bytes;
      if (chunk.byteLength > room) {
        isCut = true;
      }
      if (room > 0) {
        chunks.push(chunk.slice(0, room));
        bytes += Math.min(chunk.byteLength, room);
      }
    },
    text: () => Buffer.concat(chunks).toString("utf8"),
    isCut: () => isCut,
  };
}
