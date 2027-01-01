import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { parseCliOptions } from "./cli-options";

test("asks unless told not to", () => {
  expect(parseCliOptions([])).toMatchObject({ yolo: false, problem: null });
  expect(parseCliOptions(["--yolo"])).toMatchObject({
    yolo: true,
    problem: null,
  });
});

test("a typo is reported, not ignored", () => {
  const { yolo, problem } = parseCliOptions(["--yollo"]);
  expect(yolo).toBe(false);
  expect(problem).toContain("--yollo");
});

const CLI_DIR = resolve(import.meta.dirname, "../..");

/** Runs the CLI from source, with no server or sign-in to turn to. */
async function runCli(...args: string[]) {
  const { PATH, HOME } = process.env;
  const cli = Bun.spawn(
    [process.execPath, "--no-env-file", "src/index.tsx", ...args],
    { cwd: CLI_DIR, env: { PATH, HOME }, stderr: "pipe" },
  );
  const [output, errors, exitCode] = await Promise.all([
    new Response(cli.stdout).text(),
    new Response(cli.stderr).text(),
    cli.exited,
  ]);
  return { output, errors, exitCode };
}

test("--version and -v print the version and exit; from source it says so", async () => {
  const expected = {
    output: "newcode development build\n",
    errors: "",
    exitCode: 0,
  };
  const [long, short, help] = await Promise.all([
    runCli("--version"),
    runCli("-v"),
    runCli("--help"),
  ]);

  expect(long).toEqual(expected);
  expect(short).toEqual(expected);
  expect(help.output).toStartWith("newcode development build\n");
  expect(help.output).toContain("--version");
});

test("without a terminal it says so and ends, as in a pipe or a script", async () => {
  const { output, errors, exitCode } = await runCli();

  expect(exitCode).toBe(1);
  expect(errors).toContain("newcode needs a terminal");
  expect(output).toBe("");
}, 10_000);
