import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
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

/** The checksum of a file, as a release has it. */
async function checksumOf(file: string): Promise<string> {
  const hash = new Bun.CryptoHasher("sha256");
  hash.update(await Bun.file(file).arrayBuffer());
  return hash.digest("hex");
}

/**
 * Runs the installer with a Bun of that version, and without a network: what
 * it downloads is `download`, or nothing. Its checksum is the right one unless
 * `checksum` is another, or null for a release that has none.
 */
async function install(
  version: string,
  download?: string,
  {
    checksum,
    env = {},
  }: { checksum?: string | null; env?: Record<string, string> } = {},
) {
  const published =
    checksum === undefined && download !== undefined
      ? await checksumOf(download)
      : checksum;
  const checksumFile = path.join(sandbox, "published.sha256");
  await writeFile(checksumFile, `${published}  newcode.tar.gz\n`);
  // Anything but `--version` could run code from the current folder.
  await addProgram(
    "bun",
    `[ "$*" = --version ] && echo "${version}" || echo "ran: $*" >&2`,
  );
  await addProgram(
    "curl",
    download === undefined
      ? 'echo "downloading" >&2; exit 22'
      : `from="${download}"
      case "$*" in
        *.sha256*) ${published === null ? "exit 22" : `from="${checksumFile}"`} ;;
      esac
      while [ "$1" != -o ]; do shift; done
      cp "$from" "$2"`,
  );
  const proc = Bun.spawn(["/bin/sh", installer], {
    cwd: sandbox,
    env: { PATH: `${sandbox}/bin:/usr/bin:/bin`, HOME: sandbox, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stderr, exitCode };
}

test.each(["1.3.14", "1.3.3", "1.2.23", "0.9.9", "1.3", "", "what"])(
  "Bun %p is refused before anything is downloaded",
  async (version) => {
    const { stderr, exitCode } = await install(version);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("newcode needs Bun 1.4.0 or newer");
    expect(stderr).toContain(`You have Bun ${version || "unknown"}`);
    expect(stderr).toContain("bun upgrade");
    expect(stderr).not.toContain("downloading");
    expect(stderr).not.toContain("ran:");
  },
);

test.each(["1.4.0", "1.4.1", "1.5.0", "2.0.0", "1.10.0", "1.4.1-canary.1"])(
  "Bun %s is accepted",
  async (version) => {
    const { stderr } = await install(version);

    expect(stderr).toContain("downloading");
    expect(stderr).not.toContain("ran:");
  },
);

/** A release of that version, as `package-cli-release.ts` packs one. */
async function pack(version: string, { without = "" } = {}): Promise<string> {
  const release = path.join(sandbox, `release-${version}`);
  const files = {
    "bin/newcode": `#!/bin/sh\necho "newcode ${version}"\n`,
    "dist/index.js": `// ${version} ${"x".repeat(2_000)}\n`,
    "package.json": "{}\n",
    [`only-in-${version}`]: "",
  };
  for (const [name, text] of Object.entries(files)) {
    if (name !== without) {
      await Bun.write(path.join(release, "newcode", name), text);
    }
  }
  const archive = path.join(sandbox, `${version}.tar.gz`);
  const { exitCode } = Bun.spawnSync([
    "tar",
    "-czf",
    archive,
    "-C",
    release,
    "newcode",
  ]);
  expect(exitCode).toBe(0);
  return archive;
}

/** What the `newcode` command says, as the user runs it. */
function installedVersion(): string {
  const command = path.join(sandbox, ".local/bin/newcode");
  return Bun.spawnSync([command]).stdout.toString().trim();
}

/** Everything in the home folder that the installer could have left there. */
const inHome = async () =>
  (await readdir(sandbox)).filter((name) => name.startsWith(".")).sort();

test("a first install gives the command", async () => {
  const { exitCode } = await install("1.5.0", await pack("v1"));

  expect(exitCode).toBe(0);
  expect(installedVersion()).toBe("newcode v1");
  expect(await inHome()).toEqual([".local", ".newcode"]);
});

test("an upgrade replaces the old version, and leaves nothing of it", async () => {
  await install("1.5.0", await pack("v1"));
  const { exitCode } = await install("1.5.0", await pack("v2"));

  expect(exitCode).toBe(0);
  expect(installedVersion()).toBe("newcode v2");
  expect((await readdir(path.join(sandbox, ".newcode"))).sort()).toEqual([
    "bin",
    "dist",
    "only-in-v2",
    "package.json",
  ]);
  expect(await inHome()).toEqual([".local", ".newcode"]);
});

describe("the old version stays when the new one is", () => {
  const downloads: [string, () => Promise<string>][] = [
    [
      "not an archive",
      async () => {
        const file = path.join(sandbox, "page.html");
        await writeFile(file, "<html>Sign in to this network</html>");
        return file;
      },
    ],
    [
      "cut off",
      async () => {
        const archive = Bun.file(await pack("v2"));
        const file = path.join(sandbox, "cut.tar.gz");
        await Bun.write(file, archive.slice(0, archive.size - 40));
        return file;
      },
    ],
    ["without bin/newcode", () => pack("v2", { without: "bin/newcode" })],
    ["without its program", () => pack("v2", { without: "dist/index.js" })],
  ];

  test.each(downloads)("%s", async (_, download) => {
    await install("1.5.0", await pack("v1"));
    const { stderr, exitCode } = await install("1.5.0", await download());

    expect(exitCode).not.toBe(0);
    expect(installedVersion()).toBe("newcode v1");
    expect(stderr).toContain("Your installed version is unchanged");
    expect(await inHome()).toEqual([".local", ".newcode"]);
  });

  // The first `mv` puts the old version aside, the second one the new one in
  // its place.
  test.each([
    ["not put in its place", "exit 1"],
    ["stopped halfway", "kill -TERM $PPID; sleep 1; exit 1"],
  ])("%s", async (_, second) => {
    await install("1.5.0", await pack("v1"));
    await addProgram(
      "mv",
      `count="$(cat "${sandbox}/count" 2>/dev/null || echo 0)"
      echo "$((count + 1))" > "${sandbox}/count"
      if [ "$count" = 1 ]; then ${second}; fi
      exec /bin/mv "$@"`,
    );
    const { exitCode } = await install("1.5.0", await pack("v2"));

    expect(await Bun.file(path.join(sandbox, "count")).text()).toBe("3\n");
    expect(exitCode).not.toBe(0);
    expect(installedVersion()).toBe("newcode v1");
    expect(await inHome()).toEqual([".local", ".newcode"]);
  });
});

test.each([
  ["Linux", "aarch64", true],
  ["Linux", "x86_64", false],
  ["Darwin", "arm64", false],
])(
  "%s on %s: says so if there is no newcode for it: %p",
  async (os, cpu, none) => {
    await addProgram("uname", `[ "$1" = -m ] && echo ${cpu} || echo ${os}`);
    const { stderr, exitCode } = await install("1.5.0");

    expect(exitCode).toBe(1);
    expect(stderr.includes("There is no newcode for Linux on ARM yet")).toBe(
      none,
    );
    expect(stderr.includes("could not be downloaded")).toBe(!none);
  },
);

test("a first install that fails leaves nothing", async () => {
  const { stderr, exitCode } = await install(
    "1.5.0",
    await pack("v1", { without: "bin/newcode" }),
  );

  expect(exitCode).toBe(1);
  expect(stderr).toContain("the download has no bin/newcode");
  expect(stderr).not.toContain("Your installed version");
  expect(await inHome()).toEqual([".local"]);
});

describe("the checksum of the download", () => {
  test("a download with another one isn't installed", async () => {
    await install("1.5.0", await pack("v1"));
    const { stderr, exitCode } = await install("1.5.0", await pack("v2"), {
      checksum: "0".repeat(64),
    });

    expect(exitCode).toBe(1);
    expect(stderr).toContain("isn't the file that was published");
    expect(stderr).toContain("Your installed version is unchanged");
    expect(installedVersion()).toBe("newcode v1");
    expect(await inHome()).toEqual([".local", ".newcode"]);
  });

  test.each(["", "not a checksum", "abc"])(
    "a published one that says %p counts for nothing",
    async (checksum) => {
      const { exitCode } = await install("1.5.0", await pack("v1"), {
        checksum,
      });

      expect(exitCode).toBe(1);
      expect(await inHome()).toEqual([".local"]);
    },
  );

  test.each(["latest", "v0.9.2", "v0.10.0", "v1.0.0", "v0.9.10"])(
    "without one, %s isn't installed",
    async (version) => {
      const { stderr, exitCode } = await install("1.5.0", await pack("v1"), {
        checksum: null,
        env: { NEWCODE_VERSION: version },
      });

      expect(exitCode).toBe(1);
      expect(stderr).toContain("checksum could not be downloaded");
      expect(await inHome()).toEqual([".local"]);
    },
  );

  test.each(["v0.9.1", "v0.9.0", "v0.7.4", "v0.2.0"])(
    "%s was published without one",
    async (version) => {
      const { stderr, exitCode } = await install("1.5.0", await pack("v1"), {
        checksum: null,
        env: { NEWCODE_VERSION: version },
      });

      expect(exitCode).toBe(0);
      expect(stderr).toContain("has no checksum");
      expect(installedVersion()).toBe("newcode v1");
    },
  );
});

describe("NEWCODE_INSTALL_DIR", () => {
  const into = (folder: string) => ({ env: { NEWCODE_INSTALL_DIR: folder } });

  test("a folder of something else is left alone", async () => {
    const folder = path.join(sandbox, "work");
    await Bun.write(path.join(folder, "thesis.txt"), "three years");
    const { stderr, exitCode } = await install(
      "1.5.0",
      await pack("v1"),
      into(folder),
    );

    expect(exitCode).toBe(1);
    expect(stderr).toContain("is not a newcode folder");
    expect(await readdir(folder)).toEqual(["thesis.txt"]);
    expect(await Bun.file(path.join(folder, "thesis.txt")).text()).toBe(
      "three years",
    );
  });

  test("so is a file", async () => {
    const file = path.join(sandbox, "notes");
    await writeFile(file, "mine");
    const { exitCode } = await install("1.5.0", await pack("v1"), into(file));

    expect(exitCode).toBe(1);
    expect(await Bun.file(file).text()).toBe("mine");
  });

  test("an empty folder and newcode's own are used", async () => {
    const folder = path.join(sandbox, "empty");
    await mkdir(folder);
    const first = await install("1.5.0", await pack("v1"), into(folder));
    const second = await install("1.5.0", await pack("v2"), into(folder));

    expect([first.exitCode, second.exitCode]).toEqual([0, 0]);
    expect(installedVersion()).toBe("newcode v2");
  });
});
