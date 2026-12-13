import { Glob } from "bun";

// The shop can only show errors that have a code.
const PLAIN_ERROR = /\bnew (?:Range|Type)?Error\(/;

const problems: string[] = [];
for await (const file of new Glob("src/**/*.ts").scan(".")) {
  if (file === "src/platform/errors.ts") {
    continue;
  }
  const lines = (await Bun.file(file).text()).split("\n");
  for (const [index, line] of lines.entries()) {
    if (PLAIN_ERROR.test(line)) {
      problems.push(
        `${file}:${index + 1} error: throw a ShopError from src/platform/errors.ts`,
      );
    }
  }
}

if (problems.length > 0) {
  console.error(problems.sort().join("\n"));
  process.exit(1);
}
