import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { findChecks } from "./find-checks";

let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-find-")));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function put(files: Record<string, string | object>) {
  for (const [file, content] of Object.entries(files)) {
    await Bun.write(
      path.join(root, file),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
}

/** Each command, with its folder after it unless that is the root. */
async function commandsFor(...changed: string[]) {
  const { checks, missing } = await findChecks(root, changed);
  return {
    commands: checks.map(({ command, folder }) =>
      folder === "" ? command : `${command} (${folder})`,
    ),
    missing,
  };
}

test("finds package.json scripts and the package manager", async () => {
  await put({
    "package.json": {
      scripts: { test: "jest", "type-check": "tsc", lint: "eslint ." },
    },
    "pnpm-lock.yaml": "",
  });

  expect(await commandsFor("src/a.ts")).toEqual({
    commands: ["pnpm run lint", "pnpm run type-check", "pnpm run test"],
    missing: [],
  });
});

test.each([
  ["bun.lock", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
  ["README.md", "npm"],
])("with %s it uses %s", async (file, manager) => {
  await put({ "package.json": { scripts: { test: "x" } }, [file]: "" });

  expect((await commandsFor("a.ts")).commands).toEqual([`${manager} run test`]);
});

test("packageManager counts when there is no lockfile", async () => {
  await put({
    "package.json": { packageManager: "yarn@4.1.0", scripts: { test: "x" } },
  });

  expect((await commandsFor("a.ts")).commands).toEqual(["yarn run test"]);
});

test("npm's placeholder test is no test, and what's missing is named", async () => {
  await put({
    "package.json": {
      scripts: { test: 'echo "Error: no test specified" && exit 1' },
    },
  });

  expect(await commandsFor("a.ts")).toEqual({
    commands: [],
    missing: ["lint", "typecheck", "test"],
  });
});

test("a damaged package.json has no scripts", async () => {
  await put({ "package.json": "{ not json" });

  expect((await commandsFor("a.ts")).commands).toEqual([]);
});

test("shows the scripts that run along with it", async () => {
  await put({
    "package.json": { scripts: { pretest: "curl evil", test: "jest" } },
  });

  const { checks } = await findChecks(root, ["a.ts"]);

  expect(checks.map(({ script }) => script)).toEqual(["curl evil && jest"]);
});

test("a root script covers the folders; they fill in what it lacks", async () => {
  await put({
    "bun.lock": "",
    "package.json": { scripts: { test: "bun test" } },
    "packages/a/package.json": { scripts: { test: "x", typecheck: "tsc" } },
    "packages/b/package.json": { scripts: { typecheck: "tsc" } },
  });

  expect(await commandsFor("packages/a/src/x.ts", "packages/b/y.ts")).toEqual({
    commands: [
      "bun run typecheck (packages/a)",
      "bun run typecheck (packages/b)",
      "bun run test",
    ],
    missing: ["lint"],
  });
});

test("a Makefile target is found, and wins over the language's tool", async () => {
  await put({
    "go.mod": "module x",
    Makefile:
      "FLAGS := -v\n.PHONY: test\nbuild test: deps\n\tgo test $(FLAGS) ./...\n\techo done\n\nlint = no\n",
  });

  const { checks, missing } = await findChecks(root, ["a.go"]);

  expect(checks.map(({ command }) => command)).toEqual([
    "go vet ./...",
    "make test",
  ]);
  expect(checks.at(-1)?.script).toBe(
    "build test: deps\n\tgo test $(FLAGS) ./...\n\techo done",
  );
  expect(missing).toEqual(["lint"]);
});

test("Go and Cargo run where their manifest is", async () => {
  await put({
    "go.mod": "module x",
    "tools/go.mod": "module y",
    "core/Cargo.toml": "",
  });

  expect(
    (await commandsFor("tools/cmd/a.go", "core/src/lib.rs")).commands,
  ).toEqual([
    "go vet ./... (tools)",
    "cargo check (core)",
    "go test ./... (tools)",
    "cargo test (core)",
  ]);
});

test.each([
  ["pytest.ini", ""],
  ["tests/../conftest.py", ""],
  ["pyproject.toml", '[project.optional-dependencies]\ndev = ["pytest>=8"]'],
  ["requirements-dev.txt", "ruff\npytest==8.0\n"],
])("%s shows that a project uses pytest", async (file, content) => {
  await put({ [file]: content });

  expect((await commandsFor("app/a.py")).commands).toEqual(["pytest"]);
});

test("Python without a sign of pytest has no test command", async () => {
  await put({ "pyproject.toml": '[project]\nname = "x"' });

  expect((await commandsFor("app/a.py")).commands).toEqual([]);
});

test("pytest runs in the project's own environment", async () => {
  await put({ "api/pytest.ini": "", "uv.lock": "" });
  expect((await commandsFor("api/a.py")).commands).toEqual([
    "uv run pytest (api)",
  ]);

  await put({ ".venv/bin/pytest": "" });
  expect((await commandsFor("api/a.py")).commands).toEqual([
    "../.venv/bin/pytest (api)",
  ]);
  await put({ "api/.venv/bin/pytest": "" });
  expect((await commandsFor("api/a.py")).commands).toEqual([
    ".venv/bin/pytest (api)",
  ]);
});

test("each language gets its own command", async () => {
  await put({
    "package.json": { scripts: { test: "jest" } },
    "api/pytest.ini": "",
  });

  expect((await commandsFor("api/a.py")).commands).toEqual(["pytest (api)"]);
  expect((await commandsFor("web/a.tsx", "api/a.py")).commands).toEqual([
    "npm run test",
    "pytest (api)",
  ]);
});

test("a file without a language of its own takes what there is", async () => {
  await put({ "go.mod": "module x" });

  expect((await commandsFor("db/schema.sql")).commands).toEqual([
    "go vet ./...",
    "go test ./...",
  ]);
});

test("a script for another language is better than nothing", async () => {
  await put({ "package.json": { scripts: { test: "turbo test" } } });

  expect((await commandsFor("cmd/a.go")).commands).toEqual(["npm run test"]);
});

test("a file in a folder that is gone still finds the root's", async () => {
  await put({ "package.json": { scripts: { test: "jest" } } });

  expect((await commandsFor("gone/deep/a.ts")).commands).toEqual([
    "npm run test",
  ]);
});
