import path from "node:path";
import { shellEnv } from "../permissions/shell-env";
import { readOutput, startProcessGroup } from "../processes/process-group";
import type { Sandbox } from "../sandbox/sandbox";
import {
  type DiagnosticsProvider,
  type DiagnosticsResult,
  type FoundError,
  STOPPED,
} from "./provider";
import { installedTypescript, typescript5Options } from "./tsconfig";

/** The first with `--no-follow-imports`. */
const NEEDS_BUN = ">=1.5.0";

/**
 * Bun's own type checker: the Bun that runs newcode has it, so a project needs
 * nothing installed, and it runs none of the project's code.
 */
export function bunCheckProvider({
  sandbox,
  bunVersion = Bun.version,
}: {
  sandbox: Sandbox;
  bunVersion?: string;
}): DiagnosticsProvider {
  return {
    name: "bun check",
    async check({ tsconfig, files }, signal) {
      if (!Bun.semver.satisfies(bunVersion, NEEDS_BUN)) {
        return {
          ok: false,
          reason: `type checking needs Bun 1.5 or newer, and this is ${bunVersion}`,
        };
      }
      const typescript = installedTypescript(tsconfig);
      const argv = [
        process.execPath,
        "check",
        // Without it, a `check` script, file or program of the project runs.
        "--no-script",
        "--no-pretty",
        "--all",
        // It would leave a `.tsbuildinfo` file in the project.
        ...["--incremental", "false", "--composite", "false"],
        ...(typescript !== null && typescript.major < 6
          ? typescript5Options(tsconfig)
          : []),
        ...(files === null ? [] : ["--no-follow-imports", "--", ...files]),
      ];
      return run(argv, path.dirname(tsconfig), sandbox, signal);
    },
    close() {},
  };
}

async function run(
  argv: string[],
  cwd: string,
  sandbox: Sandbox,
  signal: AbortSignal,
): Promise<DiagnosticsResult> {
  if (signal.aborted) {
    return STOPPED;
  }
  const env = shellEnv([]);
  const group = startProcessGroup({
    ...(sandbox.isOn ? await sandbox.wrap(argv, env) : { argv, env }),
    cwd,
  });
  const onAbort = () => group.kill();
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) {
    // While it was being started.
    onAbort();
  }
  // The errors are on stdout; stderr has the reason when there is none.
  const output = { stdout: "", stderr: "" };
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  const reading = readOutput(group, (chunk, stream) => {
    output[stream] += decoders[stream].decode(chunk, { stream: true });
  });
  try {
    const exitCode = await reading.finished;
    return signal.aborted ? STOPPED : readReport(output, exitCode, cwd);
  } finally {
    signal.removeEventListener("abort", onAbort);
    group.kill();
    await reading.close();
  }
}

/** The path can hold brackets itself, so the last ones count. */
const ERROR_LINE = /^(.+)\((\d+),(\d+)\): error (TS\d+): (.*)$/;

function readReport(
  { stdout, stderr }: { stdout: string; stderr: string },
  exitCode: number,
  cwd: string,
): DiagnosticsResult {
  if (exitCode === 0) {
    return { ok: true, errors: [] };
  }
  const errors: FoundError[] = [];
  for (const line of stdout.split("\n")) {
    const found = ERROR_LINE.exec(line);
    if (found === null) {
      const last = errors.at(-1);
      // The details of an error are indented under it.
      if (last !== undefined && line.startsWith("  ")) {
        last.message += `\n${line}`;
      }
      continue;
    }
    const [, file = "", row = "", column = "", code = "", message = ""] = found;
    errors.push({
      file: path.resolve(cwd, file),
      line: Number(row),
      column: Number(column),
      code,
      message,
    });
  }
  // With an error in the config, the code itself wasn't checked.
  const inConfig = errors.find(({ file }) => file.endsWith(".json"));
  if (inConfig !== undefined) {
    return {
      ok: false,
      reason: `${path.relative(cwd, inConfig.file)}: ${inConfig.message.split("\n")[0]}`,
    };
  }
  return errors.length > 0
    ? { ok: true, errors }
    : {
        ok: false,
        reason:
          firstLine(stderr) ??
          firstLine(stdout) ??
          `bun check exited with code ${exitCode}`,
      };
}

function firstLine(text: string): string | undefined {
  return text
    .split("\n")
    .find((line) => line.trim() !== "")
    ?.trim();
}
