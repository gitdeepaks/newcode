import { expect, test } from "bun:test";
import { createDeleteKey } from "./delete-key";

const QUIET_MS = 60;
/** Between two presses of a user's own, and longer than the key's quiet. */
const PAUSE_MS = 120;

function setUp(remove: (id: string) => Promise<void> = async () => {}) {
  const deleted: string[] = [];
  const warnings: (string | null)[] = [];
  const key = createDeleteKey({
    quietMs: QUIET_MS,
    onArmedChange: (id) => warnings.push(id),
    remove: (id) => {
      deleted.push(id);
      return remove(id);
    },
  });
  return { key, deleted, warnings };
}

async function hold(press: () => void) {
  press();
  // A terminal waits before it repeats a held key.
  await Bun.sleep(PAUSE_MS);
  for (let count = 0; count < 12; count += 1) {
    press();
    await Bun.sleep(15);
  }
  await Bun.sleep(PAUSE_MS);
}

test("the first press warns, the second deletes", async () => {
  const { key, deleted, warnings } = setUp();

  key.press("a");
  await Bun.sleep(PAUSE_MS);
  expect(deleted).toEqual([]);
  expect(warnings).toEqual(["a"]);
  key.press("a");
  await Bun.sleep(PAUSE_MS);

  expect(deleted).toEqual(["a"]);
  expect(warnings).toEqual(["a", null]);
});

test("two quick presses delete too", async () => {
  const { key, deleted } = setUp();

  key.press("a");
  key.press("a");
  await Bun.sleep(PAUSE_MS);

  expect(deleted).toEqual(["a"]);
});

test("holding the key deletes nothing, and leaves nothing about to be", async () => {
  const { key, deleted, warnings } = setUp();

  await hold(() => key.press("a"));

  expect(deleted).toEqual([]);
  expect(warnings.at(-1)).toBeNull();
});

test("a repeat the terminal marks is ignored", async () => {
  const { key, deleted } = setUp();

  key.press("a");
  for (let count = 0; count < 3; count += 1) {
    await Bun.sleep(PAUSE_MS);
    key.press("a", { repeated: true });
  }
  await Bun.sleep(PAUSE_MS);

  expect(deleted).toEqual([]);
});

test("moving to another session takes the warning back, also just before it deletes", async () => {
  const { key, deleted } = setUp();

  key.press("a");
  key.press("a");
  key.moveTo("b");
  await Bun.sleep(PAUSE_MS);

  expect(deleted).toEqual([]);
});

test("presses while a delete runs are ignored", async () => {
  const running = Promise.withResolvers<void>();
  const { key, deleted, warnings } = setUp(() => running.promise);
  key.press("a");
  key.press("a");
  await Bun.sleep(PAUSE_MS);

  key.press("b");
  await Bun.sleep(PAUSE_MS);
  key.press("b");
  await Bun.sleep(PAUSE_MS);
  expect(deleted).toEqual(["a"]);
  expect(warnings.at(-1)).toBeNull();

  running.resolve();
  await Bun.sleep(1);
  key.press("b");
  expect(warnings.at(-1)).toBe("b");
});

test("closing the list before it deletes deletes nothing", async () => {
  const { key, deleted } = setUp();

  key.press("a");
  key.press("a");
  key.dispose();
  await Bun.sleep(PAUSE_MS);

  expect(deleted).toEqual([]);
});
