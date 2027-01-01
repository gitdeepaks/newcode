import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const SECRET = "stand-in-for-a-secret";

let base: string;
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "newcode-own-env-")));
  await mkdir(join(base, "config/newcode"), { recursive: true });
  await writeFile(
    join(base, "config/newcode/config.json"),
    '{"passEnv":["SHARED_TOKEN"]}',
  );
});
afterEach(() => rm(base, { recursive: true, force: true }));

const probeSchema = z.object({
  pid: z.number(),
  cwd: z.string(),
  args: z.array(z.string()),
  flags: z.array(z.string()),
  names: z.array(z.string()),
  withheld: z.array(z.string()),
  keepsSecrets: z.boolean(),
  /** What any program of the user's can read of this one. */
  seen: z.string(),
  starts: z.number(),
});

/** Starts a program that does first what newcode does first. */
async function start(
  env: Record<string, string>,
  { args = [] }: { args?: string[] } = {},
) {
  const count = join(base, "starts");
  const probe = join(base, "probe.ts");
  await writeFile(
    probe,
    `import { appendFileSync, readFileSync } from "node:fs";
appendFileSync(${JSON.stringify(count)}, "x");
const { keepsSecrets, restartWithoutSecrets } = await import(${JSON.stringify(join(import.meta.dir, "own-env.ts"))});
restartWithoutSecrets();
const { withheldNames } = await import(${JSON.stringify(Bun.resolveSync("newcode-ai/client", import.meta.dir))});
const seen = process.platform === "linux"
  ? readFileSync("/proc/self/environ", "utf8")
  : Bun.spawnSync(["ps", "eww", "-o", "command=", "-p", String(process.pid)], { env: { PATH: "/bin:/usr/bin" } }).stdout.toString();
console.log(JSON.stringify({
  pid: process.pid, cwd: process.cwd(), args: process.argv.slice(2), flags: process.execArgv,
  names: Object.keys(process.env), withheld: withheldNames(["SHARED_TOKEN"]), keepsSecrets: keepsSecrets(), seen,
  starts: readFileSync(${JSON.stringify(count)}, "utf8").length,
}));
process.exit(7);
`,
  );
  const proc = Bun.spawn(
    [process.execPath, "--no-env-file", "--config=/dev/null", probe, ...args],
    {
      cwd: base,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: base,
        XDG_CONFIG_HOME: join(base, "config"),
        ...env,
      },
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const text = await new Response(proc.stdout).text();
  const exitCode = await proc.exited;
  return { ...probeSchema.parse(JSON.parse(text)), exitCode, child: proc.pid };
}

describe("newcode starts again without the user's other variables", () => {
  test("so no program can read them, and it goes on as it was", async () => {
    const ran = await start(
      {
        SOME_API_KEY: SECRET,
        SHARED_TOKEN: "shared",
        LANG: "en_US.UTF-8",
        TMUX: "/tmp/tmux,1,0",
      },
      { args: ["--yolo", "two words", ""] },
    );
    expect(ran.seen).not.toContain(SECRET);
    expect(ran.names).not.toContain("SOME_API_KEY");
    // What commands get, and what newcode needs itself.
    expect(ran.names).toEqual(
      expect.arrayContaining(["PATH", "HOME", "LANG", "SHARED_TOKEN", "TMUX"]),
    );
    expect(ran.keepsSecrets).toBe(false);
    expect(ran.starts).toBe(2);
    // The same process: the terminal, its keys and the exit code are as before.
    expect(ran.pid).toBe(ran.child);
    expect(ran.exitCode).toBe(7);
    expect(ran.cwd).toBe(base);
    expect(ran.args).toEqual(["--yolo", "two words", ""]);
    // Without these, Bun would load the project's `.env` and `bunfig.toml`.
    expect(ran.flags).toEqual(["--no-env-file", "--config=/dev/null"]);
  });

  test("their names are still known, for hints", async () => {
    const ran = await start({ SOME_API_KEY: SECRET, B_TOKEN: "b" });
    expect(ran.withheld).toEqual(["B_TOKEN", "SOME_API_KEY"]);
  });

  test("only if there are some", async () => {
    const ran = await start({ LANG: "en_US.UTF-8" });
    expect(ran.starts).toBe(1);
    expect(ran.withheld).toEqual([]);
  });

  test("once, whatever the environment says", async () => {
    const first = await start({ SOME_API_KEY: SECRET });
    expect(first.starts).toBe(2);
    // As another newcode would leave it to a program that starts this one.
    for (const left of [
      "x",
      '{"pid":1,"names":["OLD_KEY"]}',
      `{"pid":${first.pid},"names":[]}`,
    ]) {
      await rm(join(base, "starts"));
      const ran = await start({
        SOME_API_KEY: SECRET,
        NEWCODE_LEFT_BEHIND: left,
      });
      expect(ran.starts).toBe(2);
      expect(ran.seen).not.toContain(SECRET);
      expect(ran.withheld).toEqual(["SOME_API_KEY"]);
    }
  });
});
