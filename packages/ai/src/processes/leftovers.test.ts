import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stopLeftovers } from "./leftovers";

let dir: string;
let records: string;
/** Everything a test started, so that none outlives it. */
let seconds: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "newcode-leftovers-"));
  records = path.join(dir, "processes");
  seconds = `${80_000 + Math.floor(Math.random() * 9_000)}`;
});
afterEach(async () => {
  await Bun.spawn(["pkill", "-9", "-f", `sleep ${seconds}`]).exited;
  await rm(dir, { recursive: true, force: true });
});

/** How many processes sleep for this test. */
async function sleeping(): Promise<number> {
  const found = Bun.spawn(["pgrep", "-f", `^sleep ${seconds}`], {
    stdout: "pipe",
  });
  return (await new Response(found.stdout).text()).split("\n").length - 1;
}

async function waitFor(isTrue: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await isTrue())) {
    if (Date.now() > deadline) {
      throw new Error("It never happened");
    }
    await Bun.sleep(50);
  }
}

/** A CLI of its own process that starts `command` in the background. */
async function startCli(command: string, then = "") {
  const script = `
    import { createBackgroundCommands } from ${JSON.stringify(path.join(import.meta.dir, "../tools/background-commands.ts"))};
    import { recordProcesses } from ${JSON.stringify(path.join(import.meta.dir, "leftovers.ts"))};
    recordProcesses(${JSON.stringify(records)});
    const background = createBackgroundCommands();
    background.start({
      argv: ["bash", "-c", ${JSON.stringify(command)}],
      cwd: ${JSON.stringify(dir)},
      env: { PATH: process.env.PATH },
    });
    ${then}
    setInterval(() => {}, 1000);
  `;
  const file = path.join(dir, `${crypto.randomUUID()}.ts`);
  await Bun.write(file, script);
  return Bun.spawn([process.execPath, file], {
    stdout: "ignore",
    stderr: "inherit",
  });
}

/** The finished ones: a CLI writes `<pid>.json.new` first, then renames it. */
async function recordFiles(): Promise<string[]> {
  const names = await readdir(records).catch(() => []);
  return names.filter((name) => name.endsWith(".json"));
}

test("the next start stops what a killed CLI left running, children too", async () => {
  const cli = await startCli(`sleep ${seconds} & sleep ${seconds}; true`);
  await waitFor(async () => (await sleeping()) === 2);

  cli.kill("SIGKILL");
  await cli.exited;
  // The reason for all this: nobody else stops them.
  expect(await sleeping()).toBe(2);

  expect(await stopLeftovers(records)).toBe(1);
  expect(await sleeping()).toBe(0);
  expect(await recordFiles()).toEqual([]);
  expect(await stopLeftovers(records)).toBe(0);
});

test("also when the command itself has ended, and only its child is left", async () => {
  const cli = await startCli(
    // The first dies when nobody reads it any more; the second doesn't.
    `sleep ${seconds} & while sleep 0.1; do echo on; done`,
  );
  await waitFor(async () => (await sleeping()) === 1);
  // The child is in the record after a second.
  await waitFor(async () => {
    const [name] = await recordFiles();
    const record =
      name === undefined
        ? null
        : await Bun.file(path.join(records, name)).json();
    return record?.groups[0]?.processes.length >= 2;
  });

  cli.kill("SIGKILL");
  await cli.exited;
  await Bun.sleep(500);
  expect(await sleeping()).toBe(1);

  expect(await stopLeftovers(records)).toBe(1);
  expect(await sleeping()).toBe(0);
});

test("one that ignores being asked is killed", async () => {
  const cli = await startCli(
    `trap '' TERM; while true; do sleep ${seconds}; done`,
  );
  await waitFor(async () => (await sleeping()) === 1);
  cli.kill("SIGKILL");
  await cli.exited;

  await stopLeftovers(records);

  expect(await sleeping()).toBe(0);
});

test("what another CLI runs now is left alone", async () => {
  const cli = await startCli(`sleep ${seconds}`);
  await waitFor(async () => (await sleeping()) === 1);

  expect(await stopLeftovers(records)).toBe(0);

  expect(await sleeping()).toBe(1);
  expect(await recordFiles()).toHaveLength(1);
  cli.kill("SIGKILL");
  await cli.exited;
});

test("a program that got the number of an ended command is left alone", async () => {
  const stranger = Bun.spawn(["sleep", seconds], { detached: true });
  const hourAgo = Date.now() - 60 * 60 * 1_000;
  await Bun.write(
    path.join(records, "99999999.json"),
    JSON.stringify({
      cli: { pid: 99_999_999, startedAt: hourAgo },
      groups: [
        {
          id: stranger.pid,
          processes: [{ pid: stranger.pid, startedAt: hourAgo }],
        },
      ],
    }),
  );

  expect(await stopLeftovers(records)).toBe(0);

  expect(await sleeping()).toBe(1);
  expect(await recordFiles()).toEqual([]);
});

test.each([
  ["isn't JSON", "{"],
  [
    "would signal every process",
    '{"cli":{"pid":99999999,"startedAt":0},"groups":[{"id":1,"processes":[{"pid":1,"startedAt":0}]}]}',
  ],
])("a record that %s is dropped", async (_, content) => {
  await Bun.write(path.join(records, "99999999.json"), content);
  expect(await stopLeftovers(records)).toBe(0);
  expect(await recordFiles()).toEqual([]);
});

test("a CLI that ends by itself leaves nothing, and no record", async () => {
  const cli = await startCli(
    `sleep ${seconds}`,
    "setTimeout(() => process.exit(0), 500);",
  );
  await waitFor(async () => (await sleeping()) === 1);
  await cli.exited;

  await waitFor(async () => (await sleeping()) === 0);
  expect(await recordFiles()).toEqual([]);
});
