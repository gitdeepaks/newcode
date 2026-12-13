import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { type CheckKind, checkKinds } from "./result";

export type FoundCheck = {
  kind: CheckKind;
  argv: [string, ...string[]];
  /** `argv` as a user would type it. */
  command: string;
  /** Where to run it, from the Workspace root; "" for the root itself. */
  folder: string;
  /** What a script or Makefile target runs, for the user to judge. */
  script: string | null;
};

type Language = "web" | "rust" | "go" | "python";

const LANGUAGES: readonly [Language, RegExp][] = [
  [
    "web",
    /\.(?:[cm]?[jt]sx?|json[c5]?|css|s[ac]ss|less|html?|vue|svelte|astro)$/,
  ],
  ["rust", /\.rs$/],
  ["go", /\.go$/],
  ["python", /\.pyi?$/],
];

const SCRIPT_NAMES: Record<CheckKind, readonly string[]> = {
  lint: ["lint"],
  typecheck: ["typecheck", "type-check", "check:types", "check"],
  test: ["test"],
};

/** What `npm init` writes, which only fails. */
const PLACEHOLDER_TEST = /echo .*no test specified/;

const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];
const TARGET_NAMES: Record<CheckKind, string> = {
  lint: "lint",
  typecheck: "typecheck",
  test: "test",
};

const LOCKFILES = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
] as const;

const manifestSchema = z.object({
  scripts: z.record(z.string(), z.string()).catch({}),
  packageManager: z.string().optional().catch(undefined),
});

/** Where pytest is set up, and what shows it. */
const PYTEST_SIGNS: readonly [string, RegExp][] = [
  ["pytest.ini", /^/],
  ["conftest.py", /^/],
  ["pyproject.toml", /\bpytest\b/],
  ["setup.cfg", /\bpytest\b/],
  ["tox.ini", /\bpytest\b/],
  ["requirements.txt", /^pytest\b/m],
  ["requirements-dev.txt", /^pytest\b/m],
];

/**
 * Finds the project's own lint, typecheck and test commands for the files
 * that changed, and says which kinds it has none for.
 *
 * Each file picks the command for its language. A script or Makefile target
 * in the root covers the project, so it comes before those of the folders
 * around the file. A language's own tool runs where its manifest is.
 */
export async function findChecks(
  root: string,
  changedFiles: readonly string[],
): Promise<{ checks: FoundCheck[]; missing: CheckKind[] }> {
  const places = new Map(
    changedFiles.map((file) => {
      const folder = path.posix.dirname(file);
      const language = languageOf(file);
      return [
        `${language} ${folder}`,
        { folder: folder === "." ? "" : folder, language },
      ];
    }),
  );
  const project = openProject(root);
  const checks: FoundCheck[] = [];
  const missing: CheckKind[] = [];
  for (const kind of checkKinds) {
    const found = new Map<string, FoundCheck>();
    for (const { folder, language } of places.values()) {
      const check = await findCheck(project, kind, folder, language);
      if (check !== null) {
        found.set(`${check.folder}\n${check.command}`, check);
      }
    }
    if (found.size === 0) {
      missing.push(kind);
    }
    checks.push(...found.values());
  }
  return { checks, missing };
}

function languageOf(file: string): Language | null {
  const match = LANGUAGES.find(([, names]) => names.test(file));
  return match === undefined ? null : match[0];
}

type Project = ReturnType<typeof openProject>;

async function findCheck(
  project: Project,
  kind: CheckKind,
  folder: string,
  language: Language | null,
): Promise<FoundCheck | null> {
  const upwards = foldersUp(folder);
  const rootFirst = ["", ...upwards.filter((name) => name !== "")];
  const isForScripts = language === "web" || language === null;
  for (const place of rootFirst) {
    const check =
      (isForScripts ? await project.script(place, kind) : null) ??
      (await project.target(place, kind));
    if (check !== null) {
      return check;
    }
  }
  for (const place of upwards) {
    const check = await project.tool(place, kind, language);
    if (check !== null) {
      return check;
    }
  }
  // Better another language's script than none: it may run everything.
  for (const place of isForScripts ? [] : rootFirst) {
    const check = await project.script(place, kind);
    if (check !== null) {
      return check;
    }
  }
  return null;
}

/** The folder and those above it, up to the Workspace root. */
function foldersUp(folder: string): string[] {
  const parts = folder === "" ? [] : folder.split("/");
  return Array.from({ length: parts.length + 1 }, (_, index) =>
    parts.slice(0, parts.length - index).join("/"),
  );
}

/** Reads each manifest once, however many files share it. */
function openProject(root: string) {
  const texts = new Map<string, Promise<string | null>>();

  function read(folder: string, name: string): Promise<string | null> {
    const file = path.join(root, folder, name);
    const known = texts.get(file);
    if (known !== undefined) {
      return known;
    }
    const text = readFile(file, "utf8").catch(() => null);
    texts.set(file, text);
    return text;
  }

  const has = (folder: string, name: string) =>
    existsSync(path.join(root, folder, name));

  async function manifest(folder: string) {
    const text = await read(folder, "package.json");
    if (text === null) {
      return null;
    }
    try {
      return manifestSchema.parse(JSON.parse(text));
    } catch {
      return null;
    }
  }

  async function packageManager(folder: string): Promise<string> {
    for (const place of foldersUp(folder)) {
      const lockfile = LOCKFILES.find(([name]) => has(place, name));
      if (lockfile !== undefined) {
        return lockfile[1];
      }
      const named = /^(bun|pnpm|yarn|npm)@/.exec(
        (await manifest(place))?.packageManager ?? "",
      )?.[1];
      if (named !== undefined) {
        return named;
      }
    }
    return "npm";
  }

  async function script(
    folder: string,
    kind: CheckKind,
  ): Promise<FoundCheck | null> {
    const scripts = (await manifest(folder))?.scripts ?? {};
    const name = SCRIPT_NAMES[kind].find(
      (name) =>
        scripts[name] !== undefined &&
        scripts[name].trim() !== "" &&
        !PLACEHOLDER_TEST.test(scripts[name]),
    );
    if (name === undefined) {
      return null;
    }
    // Package managers run these two along with it.
    const text = [`pre${name}`, name, `post${name}`]
      .flatMap((name) => scripts[name] ?? [])
      .join(" && ");
    return found(kind, folder, text, await packageManager(folder), "run", name);
  }

  async function target(
    folder: string,
    kind: CheckKind,
  ): Promise<FoundCheck | null> {
    for (const file of MAKEFILES) {
      const text = await read(folder, file);
      if (text !== null) {
        const recipe = recipeOf(text, TARGET_NAMES[kind]);
        return recipe === null
          ? null
          : found(kind, folder, recipe, "make", TARGET_NAMES[kind]);
      }
    }
    return null;
  }

  async function tool(
    folder: string,
    kind: CheckKind,
    language: Language | null,
  ): Promise<FoundCheck | null> {
    const isFor = (its: Language) => language === its || language === null;
    if (kind === "lint") {
      return null;
    }
    if (isFor("rust") && has(folder, "Cargo.toml")) {
      const command = kind === "test" ? "test" : "check";
      return found(kind, folder, null, "cargo", command);
    }
    if (isFor("go") && has(folder, "go.mod")) {
      const command = kind === "test" ? "test" : "vet";
      return found(kind, folder, null, "go", command, "./...");
    }
    if (kind === "test" && isFor("python") && (await usesPytest(folder))) {
      const [program, ...args] = pytestCommand(folder);
      return found(kind, folder, null, program, ...args);
    }
    return null;
  }

  async function usesPytest(folder: string): Promise<boolean> {
    for (const [file, sign] of PYTEST_SIGNS) {
      const text = await read(folder, file);
      if (text !== null && sign.test(text)) {
        return true;
      }
    }
    return false;
  }

  function pytestCommand(folder: string): [string, ...string[]] {
    for (const place of foldersUp(folder)) {
      for (const env of [".venv", "venv"]) {
        const program = path.posix.join(place, env, "bin", "pytest");
        if (has("", program)) {
          return [path.posix.relative(folder, program)];
        }
      }
      if (has(place, "uv.lock")) {
        return ["uv", "run", "pytest"];
      }
      if (has(place, "poetry.lock")) {
        return ["poetry", "run", "pytest"];
      }
    }
    return ["pytest"];
  }

  return { script, target, tool };
}

function found(
  kind: CheckKind,
  folder: string,
  script: string | null,
  ...argv: [string, ...string[]]
): FoundCheck {
  return { kind, argv, command: argv.join(" "), folder, script };
}

/** The rule for a Makefile target, with what it needs first; null if none. */
function recipeOf(makefile: string, target: string): string | null {
  const lines = makefile.split("\n");
  const start = lines.findIndex((line) => {
    const names = /^([^\s#:=][^#:=]*)::?(?!=)/.exec(line)?.[1];
    return names?.trim().split(/\s+/).includes(target);
  });
  if (start === -1) {
    return null;
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith("\t"));
  return [lines[start], ...rest.slice(0, end === -1 ? undefined : end)]
    .join("\n")
    .trim();
}
