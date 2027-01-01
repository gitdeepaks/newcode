import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";
import { SECRET_MARK } from "../sandbox/secret-marks";
import { bunCheckProvider } from "./bun-check";
import { createDiagnostics } from "./diagnostics";
import type {
  DiagnosticsProvider,
  DiagnosticsResult,
  DiagnosticsTarget,
  FoundError,
} from "./provider";
import { typescriptServerProvider } from "./typescript-server";

const NO_SANDBOX: Sandbox = { isOn: false, reason: "tests" };
const PACKAGE_MODULES = path.resolve(import.meta.dir, "../../node_modules");

const hasServer =
  process.platform === "darwin" &&
  (await Bun.file(
    path.join(PACKAGE_MODULES, ".bin/typescript-language-server"),
  ).exists());

let base: string;
let workspace: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-diag-")));
  workspace = path.join(base, "ws");
  await mkdir(workspace);
});
afterEach(() => rm(base, { recursive: true, force: true }));

async function write(name: string, content: string) {
  const file = path.join(workspace, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, "utf8");
}

/** Puts the real language server in the project, as its own packages. */
async function installServer() {
  await mkdir(path.join(workspace, "node_modules/.bin"), {
    recursive: true,
  });
  for (const [from, to] of [
    [Bun.resolveSync("typescript/package.json", import.meta.dir), "typescript"],
    [
      path.join(PACKAGE_MODULES, ".bin/typescript-language-server"),
      ".bin/typescript-language-server",
    ],
  ] as const) {
    const real = await realpath(from);
    await symlink(
      to === "typescript" ? path.dirname(real) : real,
      path.join(workspace, "node_modules", to),
    );
  }
}

const realSandbox = () =>
  createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
  });

function errorIn(name: string, line = 1): FoundError {
  return {
    file: path.join(workspace, name),
    line,
    column: 1,
    code: "TS2322",
    message: "Type 'number' is not assignable to type 'string'.",
  };
}

/** A provider in memory, which remembers what it was asked. */
function fakeProvider(
  answer: (
    target: DiagnosticsTarget,
    signal: AbortSignal,
  ) => DiagnosticsResult | Promise<DiagnosticsResult>,
) {
  const asked: DiagnosticsTarget[] = [];
  let isClosed = false;
  const provider: DiagnosticsProvider = {
    name: "fake",
    async check(target, signal) {
      asked.push(target);
      return answer(target, signal);
    },
    close() {
      isClosed = true;
    },
  };
  return { provider, asked, isClosed: () => isClosed };
}

function diagnosticsWith(
  providers: readonly DiagnosticsProvider[],
  afterEditMs = 200,
) {
  return createDiagnostics({
    workspaceRoot: workspace,
    sandbox: NO_SANDBOX,
    mayRunProjectCode: () => true,
    afterEditMs,
    providers,
  });
}

/** Answers only when it is stopped. */
function never(_target: DiagnosticsTarget, signal: AbortSignal) {
  return new Promise<DiagnosticsResult>((resolve) => {
    signal.addEventListener("abort", () =>
      resolve({ ok: false, reason: "stopped" }),
    );
  });
}

describe("after an edit", () => {
  beforeEach(async () => {
    await write("tsconfig.json", "{}");
    await write("a.ts", "");
  });

  test("gives the errors in the files, from the Workspace root", async () => {
    const { provider, asked } = fakeProvider(() => ({
      ok: true,
      errors: [errorIn("a.ts", 3)],
    }));

    const report = await diagnosticsWith([provider]).afterEdit(["a.ts"]);

    expect(asked).toEqual([
      {
        tsconfig: path.join(workspace, "tsconfig.json"),
        files: [path.join(workspace, "a.ts")],
      },
    ]);
    expect(report).toEqual({
      errors: [
        {
          path: "a.ts",
          line: 3,
          column: 1,
          code: "TS2322",
          message: "Type 'number' is not assignable to type 'string'.",
        },
      ],
      total: 1,
    });
  });

  test("keeps the first 20 errors and counts them all", async () => {
    const { provider } = fakeProvider(() => ({
      ok: true,
      errors: Array.from({ length: 33 }, (_, i) => errorIn("a.ts", i + 1)),
    }));

    const report = await diagnosticsWith([provider]).afterEdit(["a.ts"]);

    expect(report?.errors).toHaveLength(20);
    expect(report?.total).toBe(33);
  });

  test("checks each file in the project nearest to it", async () => {
    await write("pkg/tsconfig.json", "{}");
    await write("pkg/src/b.ts", "");
    const { provider, asked } = fakeProvider(() => ({ ok: true, errors: [] }));

    await diagnosticsWith([provider]).afterEdit(["a.ts", "pkg/src/b.ts"]);

    expect(asked.map(({ tsconfig }) => path.relative(workspace, tsconfig)))
      // Both are asked at once.
      .toEqual(["tsconfig.json", "pkg/tsconfig.json"]);
  });

  test("says nothing of other files, and of deleted ones", async () => {
    await write("notes.md", "");
    const { provider, asked } = fakeProvider(() => ({ ok: true, errors: [] }));

    const report = await diagnosticsWith([provider]).afterEdit([
      "notes.md",
      "gone.ts",
    ]);

    expect(report).toBeNull();
    expect(asked).toEqual([]);
  });

  test("asks the next provider when one can't tell", async () => {
    const first = fakeProvider(() => ({ ok: false, reason: "too old" }));
    const second = fakeProvider(() => ({
      ok: true,
      errors: [errorIn("a.ts")],
    }));

    const report = await diagnosticsWith([
      first.provider,
      second.provider,
    ]).afterEdit(["a.ts"]);

    expect(report?.total).toBe(1);
  });

  test("a provider that throws doesn't fail the edit", async () => {
    const { provider } = fakeProvider(() => {
      throw new Error("broken");
    });

    expect(await diagnosticsWith([provider]).afterEdit(["a.ts"])).toBeNull();
  });

  test("gives up in time, and stops trying after three misses", async () => {
    const { provider, asked } = fakeProvider(never);
    const diagnostics = diagnosticsWith([provider], 50);

    const started = performance.now();
    expect(await diagnostics.afterEdit(["a.ts"])).toBeNull();
    expect(performance.now() - started).toBeLessThan(1_000);
    for (let edit = 0; edit < 4; edit++) {
      await diagnostics.afterEdit(["a.ts"]);
    }

    expect(asked).toHaveLength(3);
  });

  test("ends at once when the user stops the turn, which isn't a miss", async () => {
    const { provider, asked } = fakeProvider(never);
    const diagnostics = diagnosticsWith([provider], 60_000);

    for (let edit = 0; edit < 5; edit++) {
      const stop = new AbortController();
      const waiting = diagnostics.afterEdit(["a.ts"], stop.signal);
      stop.abort();
      expect(await waiting).toBeNull();
    }

    expect(asked).toHaveLength(5);
  });

  test("closes its providers", () => {
    const { provider, isClosed } = fakeProvider(() => ({
      ok: true,
      errors: [],
    }));
    diagnosticsWith([provider]).close();
    expect(isClosed()).toBe(true);
  });
});

describe("a check on demand", () => {
  const signal = new AbortController().signal;

  test("is of the whole project for a folder, and of one for a file", async () => {
    await write("tsconfig.json", "{}");
    await write("src/a.ts", "");
    const { provider, asked } = fakeProvider(() => ({ ok: true, errors: [] }));
    const diagnostics = diagnosticsWith([provider]);

    await diagnostics.check(path.join(workspace, "src"), signal);
    await diagnostics.check(path.join(workspace, "src/a.ts"), signal);

    expect(asked.map(({ files }) => files)).toEqual([
      null,
      [path.join(workspace, "src/a.ts")],
    ]);
  });

  test("gives the reasons when no provider can tell", async () => {
    await write("tsconfig.json", "{}");
    const diagnostics = diagnosticsWith([
      fakeProvider(() => ({ ok: false, reason: "one" })).provider,
      fakeProvider(() => ({ ok: false, reason: "two" })).provider,
    ]);

    await expect(diagnostics.check(workspace, signal)).rejects.toThrow(
      "newcode can't type check this: one; two.",
    );
  });

  test("says when there is no TypeScript project", async () => {
    await expect(diagnosticsWith([]).check(workspace, signal)).rejects.toThrow(
      "There is no tsconfig.json in the workspace root",
    );
  });
});

// Users may have any Bun from 1.4.0 on. CI also runs this file on that one.
describe("on a Bun without a type checker", () => {
  const onOldBun = (sandbox: Sandbox, afterEditMs?: number) =>
    createDiagnostics({
      workspaceRoot: workspace,
      sandbox,
      mayRunProjectCode: () => true,
      bunVersion: "1.4.0",
      ...(afterEditMs === undefined ? {} : { afterEditMs }),
    });

  beforeEach(async () => {
    await write("tsconfig.json", '{"compilerOptions":{"strict":true}}');
    await write("a.ts", "export const a: string = 1;\n");
  });

  test("an edit goes on at once, and nothing of the project's runs", async () => {
    // What `bun check` means there: the project's own script.
    await write(
      "package.json",
      JSON.stringify({ scripts: { check: `touch ${base}/ran` } }),
    );
    const diagnostics = onOldBun(NO_SANDBOX);

    const started = performance.now();
    for (let edit = 0; edit < 5; edit++) {
      expect(await diagnostics.afterEdit(["a.ts"])).toBeNull();
    }

    expect(performance.now() - started).toBeLessThan(500);
    expect(await Bun.file(path.join(base, "ran")).exists()).toBe(false);
  });

  test("the diagnostics tool says why it can't check", async () => {
    await expect(
      onOldBun(NO_SANDBOX).check(workspace, AbortSignal.timeout(1_000)),
    ).rejects.toThrow(
      "type checking needs Bun 1.5 or newer, and this is 1.4.0",
    );
  });

  test.skipIf(!hasServer)(
    "an edit gets its errors from the language server, if there is one",
    async () => {
      await installServer();
      // Longer than users wait: a busy machine starts the server slowly, and
      // this is about whose errors come back, not how fast.
      const diagnostics = onOldBun(realSandbox(), 25_000);
      try {
        expect(await diagnostics.afterEdit(["a.ts"])).toMatchObject({
          errors: [{ path: "a.ts", line: 1, code: "TS2322" }],
          total: 1,
        });
      } finally {
        diagnostics.close();
      }
    },
    30_000,
  );
});

/** The same for every provider that checks TypeScript for real. */
function findsErrors(
  create: () => DiagnosticsProvider,
  { timeoutMs }: { timeoutMs: number },
) {
  const target = (files: string[] | null): DiagnosticsTarget => ({
    tsconfig: path.join(workspace, "tsconfig.json"),
    files: files?.map((file) => path.join(workspace, file)) ?? null,
  });
  const check = (provider: DiagnosticsProvider, files: string[] | null) =>
    provider.check(target(files), AbortSignal.timeout(timeoutMs));

  test(
    "finds an error, and that it is gone once fixed",
    async () => {
      await write("a.ts", "export const a: string = 1;\n");
      await write("b.ts", "export const b: number = 'b';\n");
      const provider = create();
      try {
        expect(await check(provider, ["a.ts"])).toMatchObject({
          ok: true,
          errors: [
            {
              file: path.join(workspace, "a.ts"),
              line: 1,
              column: 14,
              code: "TS2322",
              message: "Type 'number' is not assignable to type 'string'.",
            },
          ],
        });
        await write("a.ts", "export const a: string = 'a';\n");
        expect(await check(provider, ["a.ts"])).toEqual({
          ok: true,
          errors: [],
        });
        // What other files get wrong shows only in a check of the project.
        expect(await check(provider, null)).toMatchObject({
          ok: true,
          errors: [{ file: path.join(workspace, "b.ts"), code: "TS2322" }],
        });
      } finally {
        provider.close();
      }
    },
    timeoutMs,
  );
}

const hasBunCheck = Bun.semver.satisfies(Bun.version, ">=1.5.0");

describe.skipIf(!hasBunCheck)("bun check", () => {
  const create = () => bunCheckProvider({ sandbox: NO_SANDBOX });
  const check = (files: string[] | null) =>
    create().check(
      {
        tsconfig: path.join(workspace, "tsconfig.json"),
        files: files?.map((file) => path.join(workspace, file)) ?? null,
      },
      AbortSignal.timeout(20_000),
    );

  beforeEach(() =>
    write("tsconfig.json", '{"compilerOptions":{"strict":true}}'),
  );

  findsErrors(create, { timeoutMs: 30_000 });

  test("runs none of the project's code and leaves no files", async () => {
    const touch = `await Bun.write(${JSON.stringify(path.join(base, "ran"))}, "");`;
    await write(
      "tsconfig.json",
      '{"compilerOptions":{"strict":true,"composite":true}}',
    );
    await write(
      "package.json",
      JSON.stringify({ scripts: { check: `touch ${base}/ran` } }),
    );
    await write("bunfig.toml", 'preload = ["./preload.ts"]');
    await write("preload.ts", touch);
    await write("check.ts", touch);
    const before = await readdir(workspace);

    expect(await check(["check.ts"])).toMatchObject({ ok: true });
    await check(null);

    expect(await Bun.file(path.join(base, "ran")).exists()).toBe(false);
    expect(await readdir(workspace)).toEqual(before);
  });

  test("checks a TypeScript 5 project as TypeScript 5 does", async () => {
    await write("tsconfig.json", '{"compilerOptions":{}}');
    await write("a.ts", "export function f(x) { return x; }\n");
    expect(await check(["a.ts"])).toMatchObject({
      errors: [{ code: "TS7006" }],
    });

    await write(
      "node_modules/typescript/package.json",
      '{"name":"typescript","version":"5.9.3"}',
    );
    expect(await check(["a.ts"])).toEqual({ ok: true, errors: [] });

    // What the project sets itself holds, also through `extends`.
    await write("base.json", '{"compilerOptions":{"strict":true}}');
    await write("tsconfig.json", '{"extends":"./base.json", /* why */ }');
    expect(await check(["a.ts"])).toMatchObject({
      errors: [{ code: "TS7006" }],
    });
  });

  test("can't tell when the config itself is wrong", async () => {
    await write("tsconfig.json", '{"compilerOptions":{"baseUrl":"."}}');
    await write("a.ts", "export const a: string = 1;\n");

    expect(await check(["a.ts"])).toMatchObject({
      ok: false,
      reason: expect.stringContaining("tsconfig.json: "),
    });
  });

  test("an older Bun can't tell", async () => {
    const old = bunCheckProvider({ sandbox: NO_SANDBOX, bunVersion: "1.4.0" });
    const result = await old.check(
      { tsconfig: path.join(workspace, "tsconfig.json"), files: null },
      AbortSignal.timeout(1_000),
    );
    expect(result).toEqual({
      ok: false,
      reason: "type checking needs Bun 1.5 or newer, and this is 1.4.0",
    });
  });
});

describe("typescript-language-server", () => {
  test.each([
    ["the sandbox", { mayRun: true, says: "needs newcode's sandbox" }],
    ["the user's yes", { mayRun: false, says: "hasn't allowed" }],
  ])(
    "runs project code, so it doesn't start without %s",
    async (_, { mayRun, says }) => {
      await write("tsconfig.json", "{}");
      const provider = typescriptServerProvider({
        workspaceRoot: workspace,
        sandbox: NO_SANDBOX,
        mayRunProjectCode: () => mayRun,
      });
      expect(
        await provider.check(
          { tsconfig: path.join(workspace, "tsconfig.json"), files: null },
          AbortSignal.timeout(1_000),
        ),
      ).toMatchObject({ ok: false, reason: expect.stringContaining(says) });
    },
  );

  describe.skipIf(!hasServer)("the real one", () => {
    beforeEach(async () => {
      await write("tsconfig.json", '{"compilerOptions":{"strict":true}}');
      await installServer();
    });

    findsErrors(
      () =>
        typescriptServerProvider({
          workspaceRoot: workspace,
          mayRunProjectCode: () => true,
          sandbox: realSandbox(),
        }),
      { timeoutMs: 30_000 },
    );

    test("never gets a secret that was given a source file's name", async () => {
      await write("a.ts", "const count: number = nowhere;\n");
      await write("b.ts", "const key: string = stand_in_secret;\n");
      const file = path.join(workspace, "b.ts");
      await chmod(file, 0o600 | SECRET_MARK);
      const provider = typescriptServerProvider({
        workspaceRoot: workspace,
        mayRunProjectCode: () => true,
        sandbox: realSandbox(),
      });
      try {
        const result = await provider.check(
          {
            tsconfig: path.join(workspace, "tsconfig.json"),
            files: [path.join(workspace, "a.ts"), file],
          },
          AbortSignal.timeout(30_000),
        );
        expect(JSON.stringify(result)).toContain("nowhere");
        expect(JSON.stringify(result)).not.toContain("stand_in_secret");
      } finally {
        provider.close();
      }
    }, 40_000);
  });
});
