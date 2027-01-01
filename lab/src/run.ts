import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Database, startDatabase } from "./database";
import { Lab, type Run } from "./lab";
import { packageCli } from "./package";
import type { Scenario } from "./scenario";
import { scenarios } from "./scenarios";
import { makeCertificate } from "./sign-in";
import { closeAllTerminals, LabError } from "./terminal";

const REPO = resolve(import.meta.dirname, "../..");
const TIMEOUT_S = 90;

const { values: options, positionals: wanted } = parseArgs({
  allowPositionals: true,
  options: {
    list: { type: "boolean", default: false },
    /** Another checkout, whose CLI is tested with this one's server. */
    cli: { type: "string", default: REPO },
    jobs: { type: "string", default: "4" },
    /** Leaves the scenarios' folders there, with the server's log. */
    keep: { type: "boolean", default: false },
    /** Runs each chosen scenario so many times. */
    repeat: { type: "string", default: "1" },
  },
});

type Result = {
  scenario: Scenario;
  seconds: number;
  failure: { message: string; screens: string; requests: string } | null;
};

async function requestsOf(lab: Lab | null): Promise<string> {
  try {
    return ((await lab?.state())?.requests ?? []).join("\n");
  } catch {
    return "(the server is stopped)";
  }
}

async function runScenario(
  scenario: Scenario,
  index: number,
  base: string,
  run: Run,
): Promise<Result> {
  const name = `s${index}`;
  const start = performance.now();
  let lab: Lab | null = null;
  let failure: Result["failure"] = null;
  try {
    lab = await Lab.create(name, join(base, name), run);
    const { promise, reject } = Promise.withResolvers<never>();
    const seconds = scenario.timeoutS ?? TIMEOUT_S;
    const timer = setTimeout(
      () => reject(new LabError(`It wasn't done after ${seconds} s`)),
      seconds * 1_000,
    );
    try {
      await Promise.race([scenario.run(lab), promise]);
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    failure = {
      message: error instanceof Error ? error.message : String(error),
      screens:
        error instanceof LabError && error.screen !== ""
          ? error.screen
          : ((await lab?.screens()) ?? ""),
      requests: await requestsOf(lab),
    };
  } finally {
    await lab?.close();
  }
  const seconds = (performance.now() - start) / 1_000;
  console.log(
    `${failure === null ? "✓" : "✗"} ${scenario.name} (${seconds.toFixed(1)} s)`,
  );
  if (failure !== null) {
    console.log(`  ${failure.message.split("\n").join("\n  ")}`);
  }
  return { scenario, seconds, failure };
}

async function main() {
  const times = Array.from({ length: Number(options.repeat) });
  const chosen = scenarios.filter(
    ({ name, platform }) =>
      (platform === undefined || platform === process.platform) &&
      (wanted.length === 0 ||
        wanted.some((part) => name.toLowerCase().includes(part.toLowerCase()))),
  );
  if (options.list || chosen.length === 0) {
    console.log(chosen.map(({ name }) => name).join("\n"));
    return;
  }
  // Not in a temporary folder: the sandbox lets commands write there.
  const base = await mkdtemp(join(homedir(), ".newcode-lab-"));
  const results: Result[] = [];
  let database: Database | null = null;
  try {
    console.log("Building the release…");
    const [release, certificate, started] = await Promise.all([
      packageCli(resolve(options.cli), base),
      makeCertificate(base),
      startDatabase(),
    ]);
    database = started;
    if (database === null) {
      console.log(
        "No Docker: with an in-memory Postgres, parallel requests can fail.",
      );
    }
    const run: Run = { release, certificate, database };
    const numbered = times
      .flatMap(() => chosen)
      .map((scenario, index) => ({ scenario, index }));
    const together = numbered.filter(({ scenario }) => !scenario.alone);
    async function work() {
      for (
        let next = together.shift();
        next !== undefined;
        next = together.shift()
      ) {
        results.push(await runScenario(next.scenario, next.index, base, run));
      }
    }
    await Promise.all(Array.from({ length: Number(options.jobs) }, work));
    for (const { scenario, index } of numbered) {
      if (scenario.alone) {
        results.push(await runScenario(scenario, index, base, run));
      }
    }
  } finally {
    await closeAllTerminals();
    await database?.stop();
    if (options.keep) {
      console.log(`Kept in ${base}`);
    } else {
      await rm(base, { recursive: true, force: true });
    }
  }
  await report(results);
}

async function report(results: Result[]) {
  const failed = results.filter(({ failure }) => failure !== null);
  const folder = join(REPO, "lab", "results");
  await rm(folder, { recursive: true, force: true });
  if (failed.length > 0) {
    await mkdir(folder, { recursive: true });
    for (const result of failed) {
      const { scenario, failure } = result;
      const file = `${results.indexOf(result)}-${scenario.name.replace(/\W+/g, "-").slice(0, 80)}.txt`;
      await writeFile(
        join(folder, file),
        `${failure?.message}\n\n${failure?.screens}\n${failure?.requests}`,
      );
    }
    console.log(`\nThe screens of what failed are in ${folder}`);
  }
  console.log(
    `\n${results.length - failed.length} pass, ${failed.length} fail`,
  );
  process.exitCode = failed.length === 0 ? 0 : 1;
}

await main();
// What a scenario that ran out of time still waits for would keep it open.
process.exit();
