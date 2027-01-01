import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ENV = {
  RELEASE_TAG: "v99.0.0",
  SERVER_URL: "https://newcode.example.invalid",
  CLERK_FRONTEND_API: "https://clerk.example.invalid",
  CLERK_OAUTH_CLIENT_ID: "made_up",
};

/** Packages in an empty folder, where nothing could be built. */
async function packageIn(folder: string, env: Record<string, string>) {
  const proc = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      resolve(import.meta.dirname, "package-cli-release.ts"),
    ],
    {
      cwd: folder,
      env: { PATH: process.env.PATH, ...env },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stderr, exitCode };
}

// What is built in can't be put right later: such a release never signs in.
test.each(Object.keys(ENV))(
  "a release without %s isn't built, and says what is missing",
  async (missing) => {
    const folder = await mkdtemp(join(tmpdir(), "newcode-package-"));
    try {
      const { stderr, exitCode } = await packageIn(folder, {
        ...ENV,
        [missing]: "",
      });
      expect(exitCode).toBe(1);
      expect(stderr).toStartWith(`${missing} is required`);
      expect(await readdir(folder)).toEqual([]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  },
);

test("the example address isn't a server", async () => {
  const { stderr, exitCode } = await packageIn(tmpdir(), {
    ...ENV,
    SERVER_URL: "https://example.com",
  });
  expect(exitCode).toBe(1);
  expect(stderr).toContain("must be your deployed API URL");
});
