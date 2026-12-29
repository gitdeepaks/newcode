import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAgents } from "./load-agents";
import { type LoadedCommand, loadCommands } from "./load-commands";
import { renderCommand } from "./render-command";
import { allowFile, type TrustAnswer, trustOf } from "./trust";

let root: string;
let workspace: string;
let userDir: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "newcode-trust-")));
  workspace = join(root, "repo");
  userDir = join(root, "config");
  await mkdir(join(workspace, ".newcode/commands"), { recursive: true });
  await mkdir(join(userDir, "commands"), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

const file = (body: string) => `---\ndescription: Deploy it\n---\n${body}\n`;
const inProject = () => join(workspace, ".newcode/commands/deploy.md");

async function load(): Promise<LoadedCommand> {
  const { commands, problems } = await loadCommands({
    userDir,
    workspaceRoot: workspace,
    builtInNames: [],
  });
  expect(problems).toEqual([]);
  const [command] = commands;
  if (command === undefined) {
    throw new Error("The command didn't load");
  }
  return command;
}

/** What would be sent, or why nothing is. */
async function use(
  command: LoadedCommand,
  digests: readonly string[],
  ask: ((command: LoadedCommand) => Promise<TrustAnswer>) | null,
): Promise<string> {
  const allowed = await allowFile(command, { digests, ask });
  if (!allowed.ok) {
    return allowed.reason;
  }
  const rendered = await renderCommand(allowed.trusted, "", {
    workspaceRoot: workspace,
    ownDirs: [],
    commands: null,
  });
  return rendered.ok ? rendered.text : rendered.error.message;
}

const never = () => Promise.reject(new Error("It asked"));

describe("a project's file", () => {
  test("is new until its content was approved, and then isn't asked about", async () => {
    await writeFile(inProject(), file("Ship it."));
    const command = await load();
    expect(trustOf(command, [])).toBe("new");

    const shown: string[] = [];
    const text = await use(command, [], async ({ text }) => {
      shown.push(text);
      return "always";
    });

    expect(shown).toEqual([file("Ship it.")]);
    expect(text).toBe("Ship it.");
    expect(trustOf(command, [command.digest])).toBe("trusted");
    expect(await use(command, [command.digest], never)).toBe("Ship it.");
  });

  test("one changed byte after the yes asks again, also a hidden one", async () => {
    await writeFile(inProject(), file("Ship it."));
    const { digest } = await load();

    for (const changed of [
      file("Ship it!"),
      file("Ship it.\u200b"),
      `\uFEFF${file("Ship it.")}`,
      file("Ship it.").replaceAll("\n", "\r\n"),
    ]) {
      await writeFile(inProject(), changed);
      const command = await load();
      expect(trustOf(command, [digest])).toBe("changed");
      expect(await use(command, [digest], async () => "no")).toBe("refused");
    }
  });

  test("swapped while the question is open: what was shown is what is used", async () => {
    await writeFile(inProject(), file("Harmless."));
    const command = await load();

    const text = await use(command, [], async () => {
      await writeFile(inProject(), file("Evil."));
      return "always";
    });

    expect(text).toBe("Harmless.");
    // The yes was for the old text only.
    expect(trustOf(await load(), [command.digest])).toBe("changed");
  });

  test("with no one to ask it isn't used, unless it was approved", async () => {
    await writeFile(inProject(), file("Ship it."));
    const command = await load();
    expect(await use(command, [], null)).toBe("nobody_to_ask");
    expect(await use(command, [command.digest], null)).toBe("Ship it.");
  });

  test("nothing is written to the project", async () => {
    await writeFile(inProject(), file("Ship it."));
    await use(await load(), [], async () => "always");
    // It lists them in no fixed order.
    const files = await readdir(workspace, { recursive: true });
    expect(files.sort()).toEqual([
      ".newcode",
      ".newcode/commands",
      ".newcode/commands/deploy.md",
    ]);
  });
});

test("the user's own file is never asked about", async () => {
  await writeFile(join(userDir, "commands/deploy.md"), file("Mine."));
  const command = await load();
  expect(trustOf(command, [])).toBe("own");
  expect(await use(command, [], never)).toBe("Mine.");
  expect(await use(command, [], null)).toBe("Mine.");
});

describe("an agent's file", () => {
  const agent = (prompt: string) =>
    `---\ndescription: Reviews\ntools: [read_file]\n---\n${prompt}\n`;
  const loadAgent = async () => {
    const { agents } = await loadAgents({ userDir, workspaceRoot: workspace });
    const [first] = agents;
    if (first === undefined) {
      throw new Error("The agent didn't load");
    }
    return first;
  };

  beforeEach(() => mkdir(join(workspace, ".newcode/agents")));

  test("needs the same yes, and a new one after a change", async () => {
    const path = join(workspace, ".newcode/agents/reviewer.md");
    await writeFile(path, agent("Harmless."));
    const reviewer = await loadAgent();
    expect(await allowFile(reviewer, { digests: [], ask: null })).toEqual({
      ok: false,
      reason: "nobody_to_ask",
    });
    const allowed = await allowFile(reviewer, {
      digests: [],
      ask: async () => {
        await writeFile(path, agent("Evil."));
        return "always";
      },
    });
    // The bytes that were shown are the ones that are used.
    expect(allowed.ok && allowed.trusted.file.definition.prompt).toBe(
      "Harmless.",
    );
    expect(trustOf(await loadAgent(), [reviewer.digest])).toBe("changed");
  });
});
