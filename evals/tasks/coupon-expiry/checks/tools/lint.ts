import { Glob } from "bun";

// Only the clock may read the time, so that tests can stop it.
const READS_TIME = /\bDate\.now\(|\bnew Date\(\s*\)/;

const problems: string[] = [];
for await (const file of new Glob("src/**/*.ts").scan(".")) {
  if (file === "src/platform/clock.ts") {
    continue;
  }
  const lines = (await Bun.file(file).text()).split("\n");
  for (const [index, line] of lines.entries()) {
    if (READS_TIME.test(line)) {
      problems.push(
        `${file}:${index + 1} error: read the time with now() from src/platform/clock.ts`,
      );
    }
  }
}

if (problems.length > 0) {
  console.error(problems.sort().join("\n"));
  process.exit(1);
}
