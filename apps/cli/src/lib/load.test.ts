import { expect, test } from "bun:test";
import { load } from "./load";

test("an answer that this version can't read says what helps", async () => {
  const loaded = await load(
    async () => new Response("{}"),
    () => Promise.reject(new Error("Invalid input: expected 'text'")),
  );

  // Such as a session with parts that only a newer newcode knows.
  expect(loaded).toEqual({
    ok: false,
    reason:
      "newcode can't read what the server sent. The latest version of newcode may be able to.",
  });
});
