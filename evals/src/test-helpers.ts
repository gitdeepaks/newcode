import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Writes `files` (relative path → contents) under a new temp dir. */
export async function writeTree(
  files: Record<string, string>,
  root?: string,
): Promise<string> {
  const dir = root ?? (await mkdtemp(join(tmpdir(), "newcode-eval-test-")));
  for (const [path, contents] of Object.entries(files)) {
    const fullPath = join(dir, path);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, contents);
  }
  return dir;
}

export const PASSING_TEST = `import { expect, test } from "bun:test";
test("passes", () => {
  expect(1 + 1).toBe(2);
});
`;

export const FAILING_TEST = `import { expect, test } from "bun:test";
test("fails", () => {
  expect(1 + 1).toBe(3);
});
`;
