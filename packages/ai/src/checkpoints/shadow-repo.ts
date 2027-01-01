import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import {
  access,
  constants,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { QUIET_GIT } from "../git/read-only-git";
import { outsideProgram } from "../processes/outside-program";
import { hasSecretMark } from "../sandbox/secret-files";
import { PERMISSIONS } from "../sandbox/secret-marks";
import { isBehindLink } from "./disk-files";
import { findPreciousFiles, REBUILT_FOLDERS } from "./precious-files";

/** A file as a snapshot holds it; null when there was none. */
export type FileState = {
  /** Git's mode: a file, an executable or a link. */
  mode: "100644" | "100755" | "120000";
  /** Names the content in the shadow repository. */
  oid: string;
  /** Set when they aren't the usual 0644 or 0755, which git doesn't keep. */
  permissions?: number | undefined;
  /** Whether the sandbox had marked it as a secret (ADR-0017). */
  isSecret?: true | undefined;
} | null;

export type FileChange = {
  /** From the repository's root, with forward slashes. */
  path: string;
  before: FileState;
  after: FileState;
};

export type Snapshot = {
  tree: string;
  /**
   * What was there and the snapshot doesn't hold: ignored, unreadable or too
   * big files, and folders (with a trailing slash). A file that appears later
   * was only created if it isn't in here.
   */
  hidden: ReadonlySet<string>;
  /** Looked at by name, so known to be there or not even where hidden. */
  named: ReadonlySet<string>;
  /** Files too big to hold, each with a mark that changes when it does. */
  tooBig: ReadonlyMap<string, string>;
  /** Repositories inside this one, which need a shadow of their own. */
  nested: readonly string[];
  permissions: ReadonlyMap<string, number>;
  /** Files that the sandbox had marked as secrets. */
  secrets: ReadonlySet<string>;
  /** The commit the user's own repository is at. */
  head: string | null;
  /** How much was read, so at most this much was added to the disk. */
  bytes: number;
};

export type SnapshotLimits = {
  /** New or changed files one snapshot may read in a folder without git. */
  maxFiles: number;
  maxBytes: number;
  /** Above this, a file is left out. */
  maxFileBytes: number;
};

/** Above this, a side of a diff isn't shown. */
const MAX_PATCH_BYTES = 1024 * 1024;

/** There is too much to record; the caller falls back to single files. */
export class TooMuchToRecordError extends Error {}

export type ShadowRepo = Awaited<ReturnType<typeof openShadowRepo>>;

/**
 * Snapshots of one folder, kept in a git repository of our own at `dir`. It
 * reads the user's repository, if there is one, and never writes to it.
 *
 * Each opening has its own index, so two CLIs don't wait for each other.
 */
/** How often `git add` is run while files go away under it. */
const ADD_TRIES = 10;

export async function openShadowRepo({
  root,
  dir,
  limits,
  startFromUserIndex,
}: {
  root: string;
  dir: string;
  limits: SnapshotLimits;
  /** Borrow what the user's repository already holds. Much faster. */
  startFromUserIndex: boolean;
}) {
  const userRepo = existsSync(path.join(root, ".git"))
    ? await readUserRepo(root)
    : null;
  const indexFile = path.join(dir, `index-${randomUUID()}`);
  const permissions = new Map<string, number>();
  const secrets = new Set<string>();
  let permissionsRead = false;
  let emptyBlob: Promise<string> | undefined;

  if (!existsSync(path.join(dir, "HEAD"))) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await runGit(dir, [
      "init",
      "--quiet",
      "--bare",
      `--object-format=${userRepo === null ? "sha1" : userRepo.objectFormat}`,
      dir,
    ]);
  }
  await mkdir(path.join(dir, "info"), { recursive: true });
  // Beats every other attributes file: content goes in and out as it is.
  await writeFile(
    path.join(dir, "info/attributes"),
    "* -text -eol -filter -ident -working-tree-encoding\n",
  );
  await writeFile(
    path.join(dir, "info/exclude"),
    userRepo === null
      ? REBUILT_FOLDERS.map((name) => `${name}/\n`).join("")
      : await readFile(userRepo.excludeFile, "utf8").catch(() => ""),
  );
  if (userRepo !== null && startFromUserIndex) {
    try {
      await borrowFrom(userRepo);
    } catch {
      // Say, an index format we can't copy: read every file instead.
      await rm(indexFile, { force: true });
      await rm(path.join(dir, "objects/info/alternates"), { force: true });
    }
  }

  const settings = [
    "core.bare=false",
    "core.autocrlf=false",
    "core.safecrlf=false",
    "core.untrackedCache=false",
    "core.splitIndex=false",
    "advice.addEmbeddedRepo=false",
    // Otherwise renaming a.ts to A.ts looks like a second file, and deleting
    // that one would delete the only one.
    `core.ignorecase=${ignoresCase(root)}`,
    `core.precomposeunicode=${process.platform === "darwin"}`,
  ].flatMap((setting) => ["-c", setting]);

  function git(args: readonly string[], options: GitOptions = {}) {
    return runGit(
      root,
      [...settings, "--git-dir", dir, "--work-tree", root, ...args],
      { ...options, env: { GIT_INDEX_FILE: indexFile } },
    );
  }

  async function borrowFrom(repo: UserRepo): Promise<void> {
    const { mtimeMs } = await stat(repo.indexFile);
    await copyFile(repo.indexFile, indexFile);
    // Git re-reads a file that changed in the same instant the index was
    // written. A copy with a later time would make it trust that file.
    const writtenAt = Math.floor(mtimeMs) / 1000;
    await utimes(indexFile, writtenAt, writtenAt);
    await writeFile(
      path.join(dir, "objects/info/alternates"),
      `${repo.objectsDir}\n`,
    );
    const staged = await runGit(
      root,
      ["--git-dir", dir, "--work-tree", root, "ls-files", "-z", "-s", "-v"],
      { env: { GIT_INDEX_FILE: indexFile } },
    );
    const stale: string[] = await filesStoredConverted(root);
    for (const line of fields(staged.stdout)) {
      const [info = "", file = ""] = splitOnce(line, "\t");
      const [tag = "", mode = ""] = info.split(" ");
      const isNestedRepo = mode === "160000";
      // Files the user told git not to look at, which would hide changes.
      const isUnwatched =
        tag !== "H" && tag !== "M" && existsSync(path.join(root, file));
      if (isNestedRepo || isUnwatched) {
        stale.push(file);
      }
    }
    if (stale.length > 0) {
      await runGit(
        root,
        [
          "--git-dir",
          dir,
          "--work-tree",
          root,
          "update-index",
          "-z",
          "--force-remove",
          "--stdin",
        ],
        { env: { GIT_INDEX_FILE: indexFile }, input: joined(stale) },
      );
    }
  }

  /** Reads sizes and permissions; false for a file that must be left out. */
  async function inspect(
    file: string,
    tooBig: Map<string, string>,
  ): Promise<number> {
    const stats = await lstat(path.join(root, file)).catch(() => null);
    if (stats !== null && hasSecretMark(stats)) {
      secrets.add(file);
    } else {
      secrets.delete(file);
    }
    if (stats === null || !stats.isFile()) {
      permissions.delete(file);
      return 0;
    }
    const mode = stats.mode & PERMISSIONS;
    if (mode === 0o644 || mode === 0o755) {
      permissions.delete(file);
    } else {
      permissions.set(file, mode);
    }
    if (stats.size > limits.maxFileBytes) {
      tooBig.set(file, `${stats.size}:${stats.mtimeMs}`);
      return 0;
    }
    return stats.size;
  }

  /** Whether git can take a file by name; one that is missing is fine. */
  async function canBeNamed(file: string): Promise<boolean> {
    const filePath = path.join(root, file);
    if (await isBehindLink(root, file)) {
      return false;
    }
    try {
      const stats = await lstat(filePath);
      if (stats.isFile()) {
        await access(filePath, constants.R_OK);
      }
      return stats.isFile() || stats.isSymbolicLink();
    } catch (error) {
      // Git too looks at each file it is given, and stops at one that it
      // can't: a name that is too long, or a folder that can't be entered.
      return isMissing(error);
    }
  }

  async function nameable(files: readonly string[]): Promise<string[]> {
    const checked = await Promise.all(
      [...new Set(files)].map(async (file) =>
        (await canBeNamed(file)) ? [file] : [],
      ),
    );
    return checked.flat();
  }

  async function inspectAll(
    files: readonly string[],
    tooBig: Map<string, string>,
  ): Promise<number> {
    const sizes = await Promise.all(files.map((file) => inspect(file, tooBig)));
    return sizes.reduce((sum, size) => sum + size, 0);
  }

  /** The index says nothing about permissions of files that didn't change. */
  async function readPermissionsOnce(): Promise<void> {
    if (permissionsRead) {
      return;
    }
    const { stdout } = await git(["ls-files", "-z"]);
    await inspectAll(fields(stdout), new Map());
    permissionsRead = true;
  }

  async function writeTree(): Promise<string> {
    // Borrowed objects may be missing in a partial clone; undo checks later.
    const { stdout } = await git(["write-tree", "--missing-ok"]);
    return stdout.trim();
  }

  function addByName(files: readonly string[]) {
    return git(
      ["update-index", "-z", "--add", "--remove", "--replace", "--stdin"],
      { input: joined(files) },
    );
  }

  /**
   * Git gives up when a file goes away after it saw it in its folder, as a
   * build's temporary files do. The next time it sees another moment.
   */
  async function addAllBut(
    left: readonly string[],
    triesLeft = ADD_TRIES - 1,
  ): Promise<void> {
    try {
      await git(
        [
          "add",
          "--all",
          "--ignore-errors",
          "--pathspec-from-file=-",
          "--pathspec-file-nul",
        ],
        {
          input: joined([
            ".",
            ...left.map((entry) => `:(exclude,literal,top)${entry}`),
          ]),
          // 1 means some files couldn't be read: they stay hidden.
          accepts: [1],
        },
      );
    } catch (error) {
      const isGoneFile =
        error instanceof Error && error.message.includes("unable to stat");
      if (!isGoneFile || triesLeft === 0) {
        throw error;
      }
      await addAllBut(left, triesLeft - 1);
    }
  }

  return {
    /** Records the whole folder, and `files` even if they are ignored. */
    async snapshot(files: readonly string[] = []): Promise<Snapshot> {
      const head = readHead(root);
      // It is waited for at the end. If something else fails before, this one
      // would be an error that nobody catches.
      head.catch(() => {});
      await readPermissionsOnce();
      const listed = fields(
        (
          await git(["ls-files", "-z", "-o", "-m", "--exclude-standard"], {
            // With git, most files are borrowed instead of read.
            maxFields: userRepo === null ? limits.maxFiles : undefined,
          })
        ).stdout,
      );
      const nested = listed
        .filter((entry) => entry.endsWith("/"))
        .map((entry) => entry.slice(0, -1));
      const tooBig = new Map<string, string>();
      const bytes = await inspectAll(
        listed.filter((entry) => !entry.endsWith("/")),
        tooBig,
      );
      if (bytes > limits.maxBytes) {
        throw new TooMuchToRecordError(
          `${Math.round(bytes / 1024 / 1024)} MB of files to record`,
        );
      }

      await addAllBut([...nested, ...tooBig.keys()]);
      const unheld = fields(
        (
          await git([
            "ls-files",
            "-z",
            "-o",
            "--directory",
            "--no-empty-directory",
          ])
        ).stdout,
      );
      const precious = await findPreciousFiles(
        root,
        unheld.filter(
          (entry) =>
            !tooBig.has(entry) && !nested.includes(entry.replace(/\/$/, "")),
        ),
      );
      const named = await nameable([...precious, ...files]);
      await inspectAll(named, tooBig);
      const held = new Set(named.filter((file) => !tooBig.has(file)));
      if (held.size > 0) {
        await addByName([...held]);
      }

      return {
        tree: await writeTree(),
        hidden: new Set(unheld.filter((entry) => !held.has(entry))),
        named: held,
        tooBig,
        nested,
        permissions: new Map(permissions),
        secrets: new Set(secrets),
        head: await head,
        bytes,
      };
    },

    /** Records only `files`, ignored ones included. */
    async snapshotFiles(files: readonly string[]): Promise<Snapshot> {
      const tooBig = new Map<string, string>();
      const named = await nameable(files);
      const bytes = await inspectAll(named, tooBig);
      const held = named.filter((file) => !tooBig.has(file));
      await addByName(held);
      return {
        tree: await writeTree(),
        hidden: new Set(tooBig.keys()),
        named: new Set(held),
        tooBig,
        nested: [],
        permissions: new Map(permissions),
        secrets: new Set(secrets),
        head: await readHead(root),
        bytes,
      };
    },

    /** The files that differ between two snapshots, and can be put back. */
    async changesBetween(
      before: Snapshot,
      after: Snapshot,
    ): Promise<FileChange[]> {
      if (before.tree === after.tree) {
        return [];
      }
      const { stdout } = await git([
        "diff-tree",
        "-r",
        "-z",
        "--no-renames",
        "--raw",
        before.tree,
        after.tree,
      ]);
      const changes: FileChange[] = [];
      const parts = fields(stdout);
      for (let index = 0; index + 1 < parts.length; index += 2) {
        const [info = "", file = ""] = parts.slice(index, index + 2);
        const [oldMode = "", newMode = "", oldOid = "", newOid = ""] = info
          .slice(1)
          .split(" ");
        const change = {
          path: file,
          before: fileState(oldMode, oldOid, before, file),
          after: fileState(newMode, newOid, after, file),
        };
        const isTooBig = before.tooBig.has(file) || after.tooBig.has(file);
        const wasThere =
          change.before === null &&
          !before.named.has(file) &&
          isHidden(before.hidden, file);
        if (!isTooBig && !wasThere) {
          changes.push(change);
        }
      }
      return changes;
    },

    /** The sizes of contents, by name; a missing one is left out. */
    async sizesOf(oids: readonly string[]): Promise<Map<string, number>> {
      const sizes = new Map<string, number>();
      if (oids.length === 0) {
        return sizes;
      }
      const { stdout } = await git(["cat-file", "--batch-check"], {
        input: `${oids.join("\n")}\n`,
      });
      for (const line of stdout.split("\n")) {
        const [oid = "", type, size] = line.split(" ");
        if (type === "blob") {
          sizes.set(oid, Number(size));
        }
      }
      return sizes;
    },

    /** Contents by name. All of them must exist: see `sizesOf`. */
    async contentsOf(oids: readonly string[]): Promise<Map<string, Buffer>> {
      const { bytes } = await git(["cat-file", "--batch"], {
        input: `${oids.join("\n")}\n`,
      });
      const contents = new Map<string, Buffer>();
      let at = 0;
      while (at < bytes.length) {
        // "<oid> blob <size>\n<content>\n"
        const start = bytes.indexOf(0x0a, at) + 1;
        const [oid = "", type, size] = bytes
          .toString("latin1", at, start - 1)
          .split(" ");
        if (type !== "blob") {
          throw new Error(`git can't read ${oid}`);
        }
        const end = start + Number(size);
        contents.set(oid, bytes.subarray(start, end));
        at = end + 1;
      }
      return contents;
    },

    /**
     * A unified diff of one file between two states, named `file` in its
     * headers. Null for a binary file, or one too big to show.
     */
    async patch(
      file: string,
      before: FileState,
      after: FileState,
    ): Promise<string | null> {
      emptyBlob ??= git(["hash-object", "-w", "--stdin"]).then(({ stdout }) =>
        stdout.trim(),
      );
      const empty = await emptyBlob;
      const oids = [before, after].map((state) =>
        state === null ? empty : state.oid,
      );
      const sizes = await this.sizesOf(oids);
      const isShowable = oids.every((oid) => {
        const size = sizes.get(oid);
        return size !== undefined && size <= MAX_PATCH_BYTES;
      });
      if (!isShowable) {
        return null;
      }
      const { stdout } = await git([
        // Context lines stay " " even when empty, as a diff reader expects.
        "-c",
        "diff.suppressBlankEmpty=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--unified=3",
        ...oids,
      ]);
      const hunks = stdout.search(/^@@ /m);
      if (hunks === -1 && /^Binary files /m.test(stdout)) {
        return null;
      }
      return [
        `--- ${before === null ? "/dev/null" : `a/${file}`}`,
        `+++ ${after === null ? "/dev/null" : `b/${file}`}`,
        hunks === -1 ? "" : stdout.slice(hunks),
      ].join("\n");
    },

    /** The user's commits made from one to the other, newest first. */
    async commitsBetween(from: string | null, to: string): Promise<string[]> {
      const { stdout } = await runGit(root, [
        "log",
        "--format=%h %s",
        "--max-count=20",
        from === null ? to : `${from}..${to}`,
      ]);
      return stdout.split("\n").filter((line) => line !== "");
    },

    /** This opening's own. Delete it when done; the snapshots stay. */
    indexFile,
  };
}

/**
 * Deletes every content in a shadow repository that isn't in a tree of `keep`
 * or in use by an open one, and is older than `graceMs`.
 */
export async function pruneShadowRepo({
  dir,
  keep,
  graceMs,
}: {
  dir: string;
  keep: readonly string[];
  graceMs: number;
}): Promise<void> {
  const trees = new Set<string>();
  for (const index of await listIndexes(dir)) {
    const { stdout, exitCode } = await runGit(
      dir,
      ["--git-dir", dir, "write-tree", "--missing-ok"],
      { env: { GIT_INDEX_FILE: index }, accepts: [128] },
    );
    if (exitCode === 0) {
      trees.add(stdout.trim());
    }
  }
  for (const tree of new Set(keep)) {
    // One that lost borrowed objects is no use, and would stop the pruning.
    const { exitCode } = await runGit(
      dir,
      ["--git-dir", dir, "ls-tree", "-r", "--name-only", "-z", tree],
      { accepts: [1, 128] },
    );
    if (exitCode === 0) {
      trees.add(tree);
    }
  }
  const expireAt = Math.floor((Date.now() - graceMs) / 1000);
  await runGit(dir, [
    "--git-dir",
    dir,
    "prune",
    `--expire=${graceMs === 0 ? "now" : `@${expireAt} +0000`}`,
    ...trees,
  ]);
}

/** The index of each opening of the shadow repository at `dir`. */
export async function listIndexes(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => []);
  return names
    .filter((name) => /^index-[0-9a-f-]+$/.test(name))
    .map((name) => path.join(dir, name));
}

function isHidden(hidden: ReadonlySet<string>, file: string): boolean {
  if (hidden.has(file)) {
    return true;
  }
  for (
    let slash = file.indexOf("/");
    slash !== -1;
    slash = file.indexOf("/", slash + 1)
  ) {
    if (hidden.has(file.slice(0, slash + 1))) {
      return true;
    }
  }
  return false;
}

/** Whether there is a git that newcode can start. */
export function hasGit(): boolean {
  try {
    const [git] = outsideProgram(["git"], process.env).argv;
    if (process.platform !== "darwin" || git !== "/usr/bin/git") {
      return true;
    }
    // macOS ships a stand-in that opens an installer when it is run.
    const { argv, env } = outsideProgram(["xcode-select", "-p"], process.env);
    return Bun.spawnSync(argv, { env }).exitCode === 0;
  } catch {
    return false;
  }
}

type UserRepo = {
  indexFile: string;
  objectsDir: string;
  excludeFile: string;
  objectFormat: string;
};

async function readUserRepo(root: string): Promise<UserRepo | null> {
  try {
    const { stdout } = await runGit(root, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "index",
      "--git-path",
      "objects",
      "--git-path",
      "info/exclude",
      "--show-object-format",
    ]);
    const [indexFile, objectsDir, excludeFile, objectFormat] =
      stdout.split("\n");
    return indexFile === undefined ||
      objectsDir === undefined ||
      excludeFile === undefined ||
      objectFormat === undefined
      ? null
      : { indexFile, objectsDir, excludeFile, objectFormat };
  } catch {
    return null;
  }
}

async function readHead(root: string): Promise<string | null> {
  const { stdout, exitCode } = await runGit(
    root,
    ["rev-parse", "--verify", "--quiet", "HEAD"],
    { accepts: [1, 128] },
  );
  return exitCode === 0 ? stdout.trim() : null;
}

/**
 * Files whose content in the user's repository isn't what is on disk: other
 * line endings, or a filter such as Git LFS. Those can't be borrowed.
 */
async function filesStoredConverted(root: string): Promise<string[]> {
  const [autocrlf, attributesFile, attributes] = await Promise.all([
    runGit(root, ["config", "core.autocrlf"], { accepts: [1] }),
    runGit(root, ["config", "core.attributesFile"], { accepts: [1] }),
    runGit(root, [
      "ls-files",
      "-z",
      "-c",
      "-o",
      "--",
      ":(glob)**/.gitattributes",
    ]),
  ]);
  const { stdout: infoAttributes } = await runGit(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "info/attributes",
  ]);
  const mayConvert =
    ["true", "input"].includes(autocrlf.stdout.trim()) ||
    attributesFile.stdout !== "" ||
    attributes.stdout !== "" ||
    existsSync(infoAttributes.trim()) ||
    existsSync(path.join(homedir(), ".config/git/attributes"));
  if (!mayConvert) {
    return [];
  }

  const converted: string[] = [];
  const files: string[] = [];
  const endings = await runGit(root, ["ls-files", "-z", "--eol"]);
  for (const line of fields(endings.stdout)) {
    const [info = "", file = ""] = splitOnce(line, "\t");
    const [inIndex = "", onDisk = ""] = info.split(/\s+/);
    files.push(file);
    if (inIndex.slice(2) !== onDisk.slice(2)) {
      converted.push(file);
    }
  }
  const filters = fields(
    (
      await runGit(
        root,
        [
          "check-attr",
          "-z",
          "--stdin",
          "filter",
          "ident",
          "working-tree-encoding",
        ],
        { input: joined(files) },
      )
    ).stdout,
  );
  for (let index = 0; index + 2 < filters.length; index += 3) {
    const [file = "", , value] = filters.slice(index, index + 3);
    if (value !== "unspecified" && value !== "unset") {
      converted.push(file);
    }
  }
  return converted;
}

function fileState(
  mode: string,
  oid: string,
  { permissions, secrets }: Snapshot,
  file: string,
): FileState {
  const own = permissions.get(file);
  switch (mode) {
    case "100644":
    case "100755":
      return {
        mode,
        oid,
        ...(own === undefined ? {} : { permissions: own }),
        ...(secrets.has(file) ? { isSecret: true } : {}),
      };
    case "120000":
      return { mode, oid };
    default:
      return null;
  }
}

/** Whether `A` and `a` are the same file in this folder. */
function ignoresCase(root: string): boolean {
  const flipped = root.replace(/[a-z]/gi, (letter) =>
    letter === letter.toLowerCase()
      ? letter.toUpperCase()
      : letter.toLowerCase(),
  );
  if (flipped === root) {
    return process.platform === "darwin" || process.platform === "win32";
  }
  try {
    return statSync(flipped).ino === statSync(root).ino;
  } catch {
    return false;
  }
}

type GitOptions = {
  input?: string;
  env?: Record<string, string>;
  /** Exit codes that are fine besides 0. */
  accepts?: readonly number[];
  /** Stop, and throw, once the output has more NUL-separated fields. */
  maxFields?: number | undefined;
};

async function runGit(
  cwd: string,
  args: readonly string[],
  { input = "", env = {}, accepts = [], maxFields }: GitOptions = {},
): Promise<{ stdout: string; bytes: Buffer; exitCode: number }> {
  const git = outsideProgram(["git", ...QUIET_GIT.args, ...args], {
    // The caller's GIT_DIR and the like are for the user's repository.
    ...withoutGitEnv(),
    ...QUIET_GIT.env,
    ...env,
    LC_ALL: "C",
  });
  const proc = Bun.spawn(git.argv, {
    cwd,
    env: git.env,
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const errors = new Response(proc.stderr).text();

  const chunks: Uint8Array[] = [];
  let found = 0;
  const reader = proc.stdout.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    const chunk = read.value;
    chunks.push(chunk);
    if (maxFields !== undefined) {
      for (const byte of chunk) {
        found += byte === 0 ? 1 : 0;
      }
      if (found > maxFields) {
        proc.kill();
        await proc.exited;
        throw new TooMuchToRecordError(`more than ${maxFields} files`);
      }
    }
  }
  const exitCode = await proc.exited;
  if (exitCode !== 0 && !accepts.includes(exitCode)) {
    throw new Error(
      `git ${args.find((arg) => /^[a-z]+-?[a-z]+$/.test(arg)) ?? ""} failed: ${(await errors).trim()}`,
    );
  }
  const bytes = Buffer.concat(chunks);
  return { stdout: bytes.toString("utf8"), bytes, exitCode };
}

function fields(output: string): string[] {
  return output.split("\0").filter((field) => field !== "");
}

function joined(values: readonly string[]): string {
  return values.map((value) => `${value}\0`).join("");
}

function splitOnce(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator);
  return at === -1 ? [text, ""] : [text.slice(0, at), text.slice(at + 1)];
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
