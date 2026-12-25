import { expect, test } from "bun:test";
import { createCallSchedule } from "./call-schedule";

/** Calls that end when told to, and a log of what started and ended. */
function setUp() {
  const schedule = createCallSchedule();
  const log: string[] = [];
  const ends = new Map<string, (error?: Error) => void>();

  function call(name: string, tool: string, input: unknown): Promise<string> {
    return schedule.run(tool, input, () => {
      log.push(`${name} starts`);
      return new Promise((resolve, reject) => {
        ends.set(name, (error) => {
          log.push(`${name} ends`);
          return error === undefined ? resolve(name) : reject(error);
        });
      });
    });
  }

  return {
    log,
    explore: (name: string) =>
      call(name, "task", { agent: "explore", description: "d", prompt: "p" }),
    general: (name: string) =>
      call(name, "task", { agent: "general", description: "d", prompt: "p" }),
    tool: (name: string, tool = "edit_file") => call(name, tool, {}),
    /** Ends a call, and lets what waited for it start. */
    async end(name: string, error?: Error) {
      ends.get(name)?.(error);
      await Bun.sleep(1);
    },
    settle: () => Bun.sleep(1),
  };
}

test("neighbouring explores run together, and any other call alone", async () => {
  const { log, explore, tool, end, settle } = setUp();
  const results = Promise.all([
    explore("A"),
    explore("B"),
    tool("edit"),
    explore("C"),
  ]);

  await settle();
  expect(log).toEqual(["A starts", "B starts"]);
  await end("B");
  expect(log).toEqual(["A starts", "B starts", "B ends"]);
  await end("A");
  expect(log.slice(3)).toEqual(["A ends", "edit starts"]);
  await end("edit");
  expect(log.slice(5)).toEqual(["edit ends", "C starts"]);
  await end("C");

  expect(await results).toEqual(["A", "B", "edit", "C"]);
});

test("three explores overlap, and a fourth takes the first free place", async () => {
  const { log, explore, end, settle } = setUp();
  const results = Promise.all(["A", "B", "C", "D", "E"].map(explore));

  await settle();
  expect(log).toEqual(["A starts", "B starts", "C starts"]);
  await end("B");
  expect(log.slice(3)).toEqual(["B ends", "D starts"]);
  await end("A");
  expect(log.slice(5)).toEqual(["A ends", "E starts"]);
  await end("E");
  await end("D");
  await end("C");

  expect(await results).toEqual(["A", "B", "C", "D", "E"]);
});

test("one that fails, or is slow, leaves the others as they are", async () => {
  const { log, explore, tool, end, settle } = setUp();
  const calls = [explore("A"), explore("slow"), explore("C"), tool("edit")];
  const results = Promise.allSettled(calls);

  await settle();
  await end("A", new Error("no such luck"));
  await end("C");
  expect(log).not.toContain("edit starts");
  await end("slow");
  await end("edit");

  expect((await results).map(({ status }) => status)).toEqual([
    "rejected",
    "fulfilled",
    "fulfilled",
    "fulfilled",
  ]);
});

test("general runs alone, and so does what a schedule can't read", async () => {
  const { log, explore, general, tool, end, settle } = setUp();
  const results = Promise.all([
    general("G"),
    explore("A"),
    tool("broken", "task"),
    general("H"),
  ]);

  await settle();
  for (const name of ["G", "A", "broken", "H"]) {
    expect(log.at(-1)).toBe(`${name} starts`);
    await end(name);
  }

  await results;
  expect(log).toHaveLength(8);
});
