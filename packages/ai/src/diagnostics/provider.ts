/** One error a type checker found. */
export type FoundError = {
  /** Absolute. */
  file: string;
  /** Both from 1. */
  line: number;
  column: number;
  code: string;
  message: string;
};

export type DiagnosticsTarget = {
  /** The project's `tsconfig.json`, absolute. */
  tsconfig: string;
  /** Only the errors in these files, absolute; null for the whole project. */
  files: readonly string[] | null;
};

export type DiagnosticsResult =
  | { ok: true; errors: FoundError[] }
  /** It can't tell, so nothing may be said about errors. */
  | { ok: false; reason: string };

/** Something that finds the errors in a project without changing it. */
export type DiagnosticsProvider = {
  name: string;
  check(
    target: DiagnosticsTarget,
    signal: AbortSignal,
  ): Promise<DiagnosticsResult>;
  close(): void;
};

export const STOPPED: DiagnosticsResult = {
  ok: false,
  reason: "it took too long or was stopped",
};
