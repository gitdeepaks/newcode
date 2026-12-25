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

async function logShows(text: string): Promise<boolean> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if ((await readFile(log, "utf8").catch(() => "")).includes(text)) {
      return true;
    }
    await Bun.sleep(10);
  }
  return false;
}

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

/** Which of the real caffeinates wait for `pid`. */
async function caffeinatesOf(pid: number): Promise<string> {
  const pgrep = Bun.spawn(["pgrep", "-f", `caffeinate -i -w ${pid}$`]);
  return new Response(pgrep.stdout).text();
}

test.skipIf(process.platform !== "darwin")(
  "the real caffeinate ends when newcode crashes, and doesn't hold it open",
  async () => {
    const start = `const { keepAwake } = await import(${JSON.stringify(join(import.meta.dirname, "keep-awake"))}); keepAwake();`;
    const crashing = Bun.spawn([
      process.execPath,
      "-e",
      `${start} console.log("on"); await Bun.sleep(60_000);`,
    ]);
    await crashing.stdout.getReader().read();
    while ((await caffeinatesOf(crashing.pid)) === "") {
      await Bun.sleep(10);
    }
    crashing.kill("SIGKILL");
    while ((await caffeinatesOf(crashing.pid)) !== "") {
      await Bun.sleep(10);
    }

    const quitting = Bun.spawn([process.execPath, "-e", start]);
    expect(await quitting.exited).toBe(0);
  },
);
