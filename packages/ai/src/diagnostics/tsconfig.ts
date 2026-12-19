import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

/** The `tsconfig.json` nearest to a folder, in it or above it, as tsc does. */
export function nearestTsconfig(folder: string): string | null {
  return findUp(folder, "tsconfig.json");
}

/** The folder of the `typescript` package a project uses, and its version. */
export function installedTypescript(
  tsconfig: string,
): { dir: string; major: number } | null {
  const manifest = findUp(
    path.dirname(tsconfig),
    path.join("node_modules", "typescript", "package.json"),
  );
  if (manifest === null) {
    return null;
  }
  const { version } = manifestSchema.parse(readWith(JSON.parse, manifest));
  const major = Number.parseInt(version, 10);
  return Number.isNaN(major) ? null : { dir: path.dirname(manifest), major };
}

/** What TypeScript 5 does where a project says nothing, and 6 no longer does. */
const TYPESCRIPT_5_DEFAULTS = {
  strict: "false",
  types: "*",
  noUncheckedSideEffectImports: "false",
} as const;

/**
 * For `bun check`, so it needs the Bun that has it. Options that make a newer TypeScript check a project as the version 5 it
 * has installed would: without them, code that is fine there gets errors like
 * "Cannot find name 'process'". Options the project sets itself are left out.
 */
export function typescript5Options(tsconfig: string): string[] {
  const set = new Set<string>();
  collectOptions(tsconfig, set, new Set());
  return Object.entries(TYPESCRIPT_5_DEFAULTS).flatMap(([name, value]) =>
    set.has(name) ? [] : [`--${name}`, value],
  );
}

const manifestSchema = z.object({ version: z.string() }).catch({ version: "" });
const tsconfigSchema = z
  .object({
    extends: z.union([z.string(), z.array(z.string())]).optional(),
    compilerOptions: z.record(z.string(), z.unknown()).optional(),
    references: z.array(z.object({ path: z.string() })).optional(),
  })
  .catch({});

/** The options a config sets, with those it extends and refers to. */
function collectOptions(file: string, set: Set<string>, seen: Set<string>) {
  if (seen.has(file)) {
    return;
  }
  seen.add(file);
  const config = tsconfigSchema.parse(readWith(Bun.JSONC.parse, file));
  for (const name of Object.keys(config.compilerOptions ?? {})) {
    set.add(name);
  }
  const dir = path.dirname(file);
  for (const base of [config.extends ?? []].flat()) {
    const found = resolveBase(base, dir);
    if (found !== null) {
      collectOptions(found, set, seen);
    }
  }
  for (const reference of config.references ?? []) {
    const named = path.resolve(dir, reference.path);
    collectOptions(
      named.endsWith(".json") ? named : path.join(named, "tsconfig.json"),
      set,
      seen,
    );
  }
}

function resolveBase(base: string, dir: string): string | null {
  const isFile = base.startsWith(".") || path.isAbsolute(base);
  const names = [base, `${base}.json`, `${base}/tsconfig.json`];
  for (const name of names) {
    const found = isFile
      ? path.resolve(dir, name)
      : findUp(dir, path.join("node_modules", name));
    if (found?.endsWith(".json") && existsSync(found)) {
      return found;
    }
  }
  return null;
}

function findUp(folder: string, name: string): string | null {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
    if (dir === path.dirname(dir)) {
      return null;
    }
  }
}

/** Null if it can't be read. */
function readWith(parse: (text: string) => unknown, file: string): unknown {
  try {
    return parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
