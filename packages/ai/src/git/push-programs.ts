import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { canCommandsWriteTo } from "../processes/outside-program";
import { readSettings, type Setting } from "./read-only-git";
import {
  digestOf,
  exists,
  type ProgramSetting,
  pathFrom,
  programsIn,
  runGit,
} from "./repository-programs";

/**
 * The programs that `git push` to this remote may start because the
 * repository says so: in its settings, in the address that it gives the
 * remote, or in a remote on this computer that commands can write to. Throws
 * if that can't be found out.
 */
export async function pushPrograms(
  root: string,
  remote: string,
): Promise<ProgramSetting[]> {
  const settings = await readSettings(root);
  const ofRemote = `remote.${Buffer.from(remote).toString("latin1")}.`;
  const used = settings.filter(
    ({ name }) => !name.startsWith("remote.") || name.startsWith(ofRemote),
  );
  const programs = programsIn(used, "pushing", "");
  if (used.some(({ name }) => name === `${ofRemote}vcs`)) {
    // Then the address is only for that program.
    return programs;
  }
  // As git makes them of its settings, and of its older files for remotes.
  const listed = await runGit(
    ["git", "remote", "get-url", "--push", "--all", remote],
    root,
    process.env,
  );
  if (listed === null) {
    throw new Error(`git gives no address for ${remote}`);
  }
  const addresses = listed.toString("utf8").split("\n").filter(Boolean);
  for (const address of addresses) {
    const helper = helperOf(address);
    if (helper !== null && !isUsersHelper(helper, settings)) {
      programs.push({
        name: `remote.${remote}.url`,
        program: address,
        folder: "",
        digest: digestOf(["address", address]),
      });
    }
    programs.push(...(await programsOfReceiver(root, address)));
  }
  return programs;
}

/** What git connects to by itself. */
const KNOWN_SCHEME = /^(?:https?|ftps?|git|ssh|git\+ssh|ssh\+git|file):\/\//;

/** `name` in `name::address` and `name://address`: git starts that program. */
function helperOf(address: string): string | null {
  const [, name, kind] = /^([a-z\d][a-z\d+.-]*)(::|:\/\/)/i.exec(address) ?? [];
  return name === undefined || (kind !== "::" && KNOWN_SCHEME.test(address))
    ? null
    : name;
}

/**
 * Whether the user's own settings turn addresses into ones for this helper.
 * Not for `ext`: there the address is the command.
 */
function isUsersHelper(helper: string, settings: readonly Setting[]): boolean {
  return (
    helper !== "ext" &&
    settings.some(({ isUsers, name }) => {
      const base = /^url\.(.*)\.(?:push)?insteadof$/s.exec(name)?.[1];
      return isUsers && base !== undefined && helperOf(base) === helper;
    })
  );
}

/** Those that git runs in a repository that gets a push. */
const RECEIVING_HOOKS = [
  "pre-receive",
  "update",
  "proc-receive",
  "push-to-checkout",
  "post-receive",
  "post-update",
  "reference-transaction",
  "post-index-change",
  "pre-auto-gc",
];

/**
 * A push to a folder on this computer runs git there too, with the hooks and
 * settings of that repository. They are the user's, unless the agent's
 * commands can write to it.
 */
async function programsOfReceiver(
  root: string,
  address: string,
): Promise<ProgramSetting[]> {
  const named = localFolder(address);
  if (named === null) {
    return [];
  }
  const found: ProgramSetting[] = [];
  for (const folder of [named, `${named}.git`]) {
    const cwd = path.resolve(root, folder);
    const isRepository =
      (await exists(path.join(cwd, ".git"))) ||
      (await exists(path.join(cwd, "HEAD")));
    if (!isRepository) {
      continue;
    }
    const gitDir = await pathFrom(cwd, ["--absolute-git-dir"]);
    const hooks = await pathFrom(cwd, ["--git-path", "hooks"]);
    if (gitDir === null || hooks === null) {
      throw new Error(`git can't read ${cwd}`);
    }
    const settings = await readSettings(cwd);
    if (canCommandsWriteTo(gitDir)) {
      found.push(...programsIn(settings, "receiving", folder));
    }
    const isUsersFolder = settings.findLast(
      ({ name }) => name === "core.hookspath",
    )?.isUsers;
    if (
      isUsersFolder !== true &&
      (canCommandsWriteTo(gitDir) || canCommandsWriteTo(hooks))
    ) {
      found.push(...(await hooksIn(hooks, folder)));
    }
  }
  return found;
}

/** The folder in an address without another computer in it, or null. */
function localFolder(address: string): string | null {
  if (address.startsWith("file://")) {
    return address.slice("file://".length);
  }
  // `host:path` is for ssh, unless a slash comes first.
  return helperOf(address) !== null || /^[^/]*:/.test(address) ? null : address;
}

async function hooksIn(
  hooks: string,
  folder: string,
): Promise<ProgramSetting[]> {
  const found: ProgramSetting[] = [];
  for (const name of RECEIVING_HOOKS) {
    const file = path.join(hooks, name);
    try {
      await access(file, constants.X_OK);
    } catch {
      continue;
    }
    const content = (await readFile(file)).toString("latin1");
    found.push({
      name: `the ${name} hook`,
      program: file,
      folder,
      digest: digestOf([folder, name, file, content]),
    });
  }
  return found;
}
