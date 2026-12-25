import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepAwake } from "./keep-awake";

let dir: string;
let caffeinate: string;
let log: string;

/** Stands in for caffeinate, so that this runs on Linux too. */
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "newcode-awake-"));
  caffeinate = join(dir, "caffeinate");
  log = join(dir, "log");
  await Bun.write(
    caffeinate,
    `#!/bin/sh\ntrap 'echo stopped >> "${log}"; exit' TERM\necho "$@" >> "${log}"\nwhile :; do sleep 0.05; done\n`,
  );
  await chmod(caffeinate, 0o755);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** Whether it comes true within a few seconds. */
async function comesTrue(isTrue: () => Promise<boolean>): Promise<boolean> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (await isTrue()) {
      return true;
    }
    await Bun.sleep(10);
  }
  return false;
}

const logShows = (text: string) =>
  comesTrue(async () =>
    (await readFile(log, "utf8").catch(() => "")).includes(text),
  );

test("on macOS caffeinate runs, tied to this process, until told to stop", async () => {
  const letSleep = keepAwake({ platform: "darwin", caffeinate });
  expect(await logShows(`-i -w ${process.pid}\n`)).toBe(true);

  letSleep();
  expect(await logShows("stopped")).toBe(true);
});

test("without caffeinate, nothing happens", () => {
  const letSleep = keepAwake({
    platform: "darwin",
    caffeinate: join(dir, "missing"),
  });
  expect(letSleep).not.toThrow();
});

test("on Linux, nothing runs", async () => {
  const letSleep = keepAwake({ platform: "linux", caffeinate });
  await Bun.sleep(200);
  expect(await Bun.file(log).exists()).toBe(false);
  letSleep();
});

/** Whether a real caffeinate waits for `pid`. */
async function keepsAwakeFor(pid: number): Promise<boolean> {
  const pgrep = Bun.spawn(["pgrep", "-f", `caffeinate -i -w ${pid}$`]);
  return (await new Response(pgrep.stdout).text()) !== "";
}

test.skipIf(process.platform !== "darwin")(
  "the real caffeinate ends when newcode crashes, and doesn't hold it open",
  async () => {
    const start = `const { keepAwake } = await import(${JSON.stringify(join(import.meta.dirname, "keep-awake"))}); keepAwake();`;
    const crashing = Bun.spawn([
      process.execPath,
      "-e",
      `${start} await Bun.sleep(60_000);`,
    ]);
    const { pid } = crashing;
    try {
      expect(await comesTrue(() => keepsAwakeFor(pid))).toBe(true);
    } finally {
      crashing.kill("SIGKILL");
    }
    expect(await comesTrue(async () => !(await keepsAwakeFor(pid)))).toBe(true);

    const quitting = Bun.spawn([process.execPath, "-e", start]);
    expect(await quitting.exited).toBe(0);
  },
  15_000,
);
