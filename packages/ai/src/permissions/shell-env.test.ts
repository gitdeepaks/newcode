import { expect, test } from "bun:test";
import {
  missingEnv,
  missingEnvNote,
  shellEnv,
  withheldNames,
} from "./shell-env";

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

test("what isn't a secret passes by itself", () => {
  const common = {
    PATH: "/bin",
    HOME: "/home/ada",
    LANG: "en_GB.UTF-8",
    TERM: "xterm",
    NODE_ENV: "test",
    PORT: "3000",
    DEBUG: "app:*",
  };
  expect(shellEnv([], common)).toEqual(common);
});

const missing = (
  output: string,
  command = "bun test",
  extra: string[] = [],
  exitCode = 1,
) => missingEnv({ command, output, exitCode }, extra, env);

test("a failure says which variables it seems to miss", () => {
  expect(missing("error: DATABASE_URL is not set")).toEqual(["DATABASE_URL"]);
  expect(missing("401", 'curl -H "x: $ANTHROPIC_API_KEY" a.com')).toEqual([
    "ANTHROPIC_API_KEY",
  ]);
  expect(missing("x", "node -e 'go(process.env.DATABASE_URL)'")).toEqual([
    "DATABASE_URL",
  ]);
  expect(missingEnvNote(["DATABASE_URL"])).toContain("kept DATABASE_URL");
  expect(missing('path: [ "DATABASE_URL" ],\nmessage: "Required"')).toEqual([
    "DATABASE_URL",
  ]);
  // The user passes it on already.
  expect(missing("DATABASE_URL", "", ["DATABASE_URL"])).toBeNull();
});

test.each([
  "Error: Missing API key",
  "Missing credentials. Please pass an `apiKey`",
  "The required environment variable was not found",
  "error: no credentials",
])("a failure can sound like one is missing: %s", (output) => {
  expect(missing(output)).toEqual([]);
});

test.each([
  ["error: no such file", "ls nope"],
  ["expected 3, received 4", "bun test"],
  // Searching for a name doesn't use it.
  ["", "grep -r DATABASE_URL src"],
  // The user doesn't have this one either, so sharing won't help.
  ["Missing environment variable STRIPE_KEY", "bun test"],
  ["STRIPE_KEY is not set", "bun test"],
])("other failures don't: %s", (output, command) => {
  expect(missing(output, command)).toBeNull();
});

test("a failure that the exit code hides counts if a line says so", () => {
  const error = "error: DATABASE_URL is not set";
  const hidden = (output: string, command: string) =>
    missing(output, command, [], 0);
  expect(hidden(error, "bun test 2>&1 | tail -5")).toEqual(["DATABASE_URL"]);
  expect(hidden(error, 'bun test; echo "exit=$?"')).toEqual(["DATABASE_URL"]);
  expect(hidden(error, "bun test")).toBeNull();
  expect(hidden("Missing API key", "bun test | tail")).toBeNull();
  expect(hidden(error, "grep -rn 'is not set' src | head")).toBeNull();
  expect(hidden(error, "cat docs/setup.md | head")).toBeNull();
});

test("what only mentions a variable isn't a hint", () => {
  expect(missing("(pass) rejects when the API key is missing\n1 fail")).toBe(
    null,
  );
  expect(missing("✓ DATABASE_URL is required\nexpected 1")).toBeNull();
  expect(missing("● auth › rejects a missing API key")).toBeNull();
  // The script has a value of its own for it.
  expect(missing("1 fail", "DATABASE_URL=a.db; bun test $DATABASE_URL")).toBe(
    null,
  );
  expect(
    missing("no file", "for DATABASE_URL in a b; do ls $DATABASE_URL; done"),
  ).toBeNull();
  expect(missing("DATABASE_URL connected\n1 fail")).toBeNull();
});

test("what bash sets itself isn't kept back", () => {
  expect(withheldNames([], { OLDPWD: "/a", PWD: "/b", SHLVL: "1" })).toEqual(
    [],
  );
});

test("without variables to share there is no hint", () => {
  expect(
    missingEnv({ output: "Missing API key", exitCode: 1 }, [], {}),
  ).toBeNull();
});

test("an odd name in the environment breaks nothing", () => {
  const odd = { ...env, "BAD(NAME": "a" };
  expect(missingEnv({ command: "a", output: "b", exitCode: 1 }, [], odd)).toBe(
    null,
  );
});
