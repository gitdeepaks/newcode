import { expect, test } from "bun:test";
import { shellEnv, withheldNames, withheldNote } from "./shell-env";

const env = {
  PATH: "/bin",
  LC_ALL: "C",
  Path: "/windows",
  JAVA_HOME: "/java",
  DATABASE_URL: "postgres://hidden",
  ANTHROPIC_API_KEY: "hidden",
  PLAIN_NAME: "also hidden",
  HTTPS_PROXY: "http://me:hidden@proxy",
  HTTP_PROXY: "http://proxy:80",
};

test("only known names pass", () => {
  expect(shellEnv([], env)).toEqual({
    PATH: "/bin",
    Path: "/windows",
    LC_ALL: "C",
    JAVA_HOME: "/java",
    HTTP_PROXY: "http://proxy:80",
  });
  expect(withheldNames([], env)).toEqual([
    "ANTHROPIC_API_KEY",
    "DATABASE_URL",
    "HTTPS_PROXY",
    "PLAIN_NAME",
  ]);
});

test("the user can add a name", () => {
  expect(shellEnv(["DATABASE_URL"], env)).toMatchObject({
    DATABASE_URL: "postgres://hidden",
  });
});

test("a failure that names a missing variable says why, without its value", () => {
  const note = withheldNote("error: DATABASE_URL is not set", [], env);
  expect(note).toContain("kept DATABASE_URL from this command");
  expect(note).not.toContain("hidden");
  expect(withheldNote("error: no such file", [], env)).toBeNull();
  expect(withheldNote("DATABASE_URL", ["DATABASE_URL"], env)).toBeNull();
});
