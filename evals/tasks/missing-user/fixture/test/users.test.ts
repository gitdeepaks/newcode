import { expect, test } from "bun:test";
import { findUser } from "../src/users";

test("finds a user by id", () => {
  expect(findUser("u1").name).toBe("Ada");
});

test("throws when there is no such user", () => {
  expect(() => findUser("nobody")).toThrow("No user nobody");
});
