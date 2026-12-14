import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const installer = path.join(import.meta.dir, "install.sh");

let sandbox: string;

beforeEach(async () => {
  sandbox = await mkdtemp(path.join(tmpdir(), "newcode-install-"));
  await mkdir(path.join(sandbox, "bin"));
});

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

async function addProgram(name: string, script: string) {
  const file = path.join(sandbox, "bin", name);
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
}

/** Runs the installer with a Bun of that version, and without a network. */
async function install(version: string) {
  // Anything but `--version` could run code from the current folder.
  await addProgram(
    "bun",
    `[ "$*" = --version ] && echo "${version}" || echo "ran: $*" >&2`,
  );
  await addProgram("curl", 'echo "downloading" >&2; exit 22');
  const proc = Bun.spawn(["/bin/sh", installer], {
    cwd: sandbox,
    env: { PATH: `${sandbox}/bin:/usr/bin:/bin`, HOME: sandbox },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stderr, exitCode };
}

test.each(["1.3.2", "1.2.23", "0.9.9", "1.3", "", "what"])(
  "Bun %p is refused before anything is downloaded",
  async (version) => {
    const { stderr, exitCode } = await install(version);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("newcode needs Bun 1.3.3 or newer");
    expect(stderr).toContain(`You have Bun ${version || "unknown"}`);
    expect(stderr).toContain("bun upgrade");
    expect(stderr).not.toContain("downloading");
    expect(stderr).not.toContain("ran:");
  },
);

test.each(["1.3.3", "1.3.13", "1.4.0", "2.0.0", "1.10.0", "1.3.14-canary.1"])(
  "Bun %s is accepted",
  async (version) => {
    const { stderr } = await install(version);

    expect(stderr).toContain("downloading");
    expect(stderr).not.toContain("ran:");
  },
);
