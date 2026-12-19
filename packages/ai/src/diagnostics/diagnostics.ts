import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { Sandbox } from "../sandbox/sandbox";
import { bunCheckProvider } from "./bun-check";
import type {
  DiagnosticsProvider,
  DiagnosticsTarget,
  FoundError,
} from "./provider";
import { nearestTsconfig } from "./tsconfig";
import { typescriptServerProvider } from "./typescript-server";

/** How long an edit waits for the errors in its file. */
const AFTER_EDIT_MS = 1_500;
/** Edits in a row that waited for nothing, before they stop waiting. */
const MAX_MISSES = 3;
export const MAX_ERRORS = 20;

/** An error, for the model and the screen. */
export type Diagnostic = Omit<FoundError, "file"> & {
  /** From the Workspace root. */
  path: string;
};

export type DiagnosticsReport = {
  /** The first `MAX_ERRORS`. */
  errors: Diagnostic[];
  total: number;
};

export type Diagnostics = ReturnType<typeof createDiagnostics>;

/**
 * Finds the type errors in the Workspace. Asks each provider in turn, and the
 * first that can tell answers (ADR-0019).
 */
export function createDiagnostics({
  workspaceRoot,
  sandbox,
  mayRunProjectCode,
  bunVersion = Bun.version,
  afterEditMs = AFTER_EDIT_MS,
  providers,
}: {
  workspaceRoot: string;
  sandbox: Sandbox;
  /** Whether the user lets this project's own code run, as for Checks. */
  mayRunProjectCode: () => boolean;
  /** The Bun that runs newcode. Before 1.5 it has no type checker. */
  bunVersion?: string;
  afterEditMs?: number;
  /** In order of preference. TypeScript's when not given. */
  providers?: readonly DiagnosticsProvider[];
}) {
  const root = realpathSync(workspaceRoot);
  const all = providers ?? [
    bunCheckProvider({ sandbox, bunVersion }),
    typescriptServerProvider({
      workspaceRoot: root,
      sandbox,
      mayRunProjectCode,
    }),
  ];
  /** By project. */
  const misses = new Map<string, number>();

  async function ask(target: DiagnosticsTarget, signal: AbortSignal) {
    const reasons: string[] = [];
    for (const provider of all) {
      const result = await provider.check(target, signal);
      if (result.ok) {
        return result;
      }
      reasons.push(result.reason);
      if (signal.aborted) {
        break;
      }
    }
    return { ok: false as const, reason: reasons.join("; ") };
  }

  return {
    /**
     * The errors in files the agent has just changed, from the Workspace
     * root; null if they can't be had in time. It never throws.
     */
    async afterEdit(
      files: readonly string[],
      signal?: AbortSignal,
    ): Promise<DiagnosticsReport | null> {
      const byProject = new Map<string, string[]>();
      for (const file of files.map((each) => path.join(root, each))) {
        const tsconfig =
          isCode(file) && existsSync(file)
            ? nearestTsconfig(path.dirname(file))
            : null;
        if (tsconfig !== null && (misses.get(tsconfig) ?? 0) < MAX_MISSES) {
          byProject.set(tsconfig, [...(byProject.get(tsconfig) ?? []), file]);
        }
      }
      if (byProject.size === 0) {
        return null;
      }
      const deadline = AbortSignal.timeout(afterEditMs);
      const until =
        signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
      const results = await Promise.all(
        [...byProject].map(async ([tsconfig, files]) => {
          const result = await ask({ tsconfig, files }, until).catch(
            () => null,
          );
          misses.set(
            tsconfig,
            deadline.aborted && result?.ok !== true
              ? (misses.get(tsconfig) ?? 0) + 1
              : 0,
          );
          return result;
        }),
      );
      const errors = results.flatMap((each) =>
        each?.ok === true ? [each.errors] : [],
      );
      // Half an answer would read as "the rest is fine".
      return errors.length === results.length
        ? report(root, errors.flat())
        : null;
    },

    /** The errors in a file, or in the project a folder is in. */
    async check(
      target: string,
      signal: AbortSignal,
    ): Promise<DiagnosticsReport> {
      const isFile = statSync(target).isFile();
      const folder = isFile ? path.dirname(target) : target;
      const tsconfig = nearestTsconfig(folder);
      if (tsconfig === null) {
        throw new Error(
          `There is no tsconfig.json in ${path.relative(root, folder) || "the workspace root"} or above it. Pass the path of a file or folder of a TypeScript project, or run the project's own checks with bash.`,
        );
      }
      const result = await ask(
        { tsconfig, files: isFile ? [target] : null },
        signal,
      );
      if (!result.ok) {
        throw new Error(
          `newcode can't type check this: ${result.reason}. Run the project's own typecheck command with bash instead.`,
        );
      }
      return report(root, result.errors);
    },

    close(): void {
      for (const provider of all) {
        provider.close();
      }
    },
  };
}

function isCode(file: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(file);
}

function report(root: string, errors: FoundError[]): DiagnosticsReport {
  return {
    errors: errors.slice(0, MAX_ERRORS).map(({ file, ...error }) => ({
      ...error,
      path: path.relative(root, file).split(path.sep).join("/"),
    })),
    total: errors.length,
  };
}
