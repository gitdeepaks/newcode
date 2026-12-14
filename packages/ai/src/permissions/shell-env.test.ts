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

const missing = (output: string, command = "bun test", extra: string[] = []) =>
  missingEnv({ command, output }, extra, env);

test("a failure says which variables it seems to miss", () => {
  expect(missing("error: DATABASE_URL is not set")).toEqual(["DATABASE_URL"]);
  expect(missing("401", 'curl -H "x: $ANTHROPIC_API_KEY" a.com')).toEqual([
    "ANTHROPIC_API_KEY",
  ]);
  expect(missing("x", "node -e 'go(process.env.DATABASE_URL)'")).toEqual([
    "DATABASE_URL",
  ]);
  expect(missingEnvNote(["DATABASE_URL"])).toContain("kept DATABASE_URL");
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

test("without variables to share there is no hint", () => {
  expect(missingEnv({ output: "Missing API key" }, [], {})).toBeNull();
});
