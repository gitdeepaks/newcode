import { homedir } from "node:os";
import {
  allowFile,
  type CommandRunner,
  type LoadedCommand,
  type RenderError,
  renderCommand,
  runsCommands,
} from "newcode-ai/client";
import type { AskForTrust } from "../hooks/use-trust-question";
import { getConfigRoot, getDataRoot } from "./config-paths";
import { commandFiles } from "./definition-files";
import { trustedDigests, trustFile } from "./trusted-files";
import type { TurnAgent } from "./turn-agent";
import { nobodyToAsk, whyMissing } from "./watched-files";
import { workspaceRoot } from "./workspace-root";

/** Why a command wasn't sent, for the user. */
export type NotSent = { isStopped: boolean; message: string };

/** A command that the user may send, from its file as it was read once. */
export type TrustedCommandFile = {
  /** The agent from a file, or the mode, that it is for. Null for any. */
  agent: LoadedCommand["agent"];
  /** Whether it runs commands, which need a Turn and the agent's `bash`. */
  runsCommands: boolean;
  render(
    commands: CommandRunner | null,
  ): Promise<{ ok: true; text: string } | ({ ok: false } & NotSent)>;
};

/** One use of a command that runs others. */
export type CommandRun = {
  name: string;
  /** All that the user typed, to give back if it isn't sent. */
  typed: string;
  agent: TurnAgent;
  command: TrustedCommandFile;
};

/**
 * Reads a command's file as it is now, and asks about it if it has to. What
 * the user is asked about is what is sent.
 */
export async function trustCommandFile(
  name: string,
  args: string,
  ask: AskForTrust | null,
): Promise<
  | { ok: true; command: TrustedCommandFile }
  | { ok: false; message: string }
  | "refused"
> {
  const { items, problems } = await commandFiles.refresh();
  const command = items.find((each) => each.name === name);
  if (command === undefined) {
    return { ok: false, message: whyMissing(name, problems) };
  }
  const allowed = await allowFile<LoadedCommand>(command, {
    digests: trustedDigests(command.path),
    ask,
  });
  if (!allowed.ok) {
    return allowed.reason === "refused"
      ? "refused"
      : { ok: false, message: nobodyToAsk(command.path) };
  }
  if (allowed.answer !== null) {
    trustFile(command, allowed.answer);
  }
  const { trusted } = allowed;
  return {
    ok: true,
    command: {
      agent: trusted.file.agent,
      runsCommands: runsCommands(trusted),
      async render(commands) {
        const rendered = await renderCommand(trusted, args, {
          workspaceRoot,
          home: homedir(),
          ownDirs: [getConfigRoot(), getDataRoot()],
          commands,
        });
        return rendered.ok
          ? rendered
          : describeRenderError(command.path, rendered.error);
      },
    },
  };
}

function describeRenderError(
  path: string,
  { kind, message, hasRun }: RenderError,
): { ok: false } & NotSent {
  const undo = hasRun ? " /undo takes back what its commands changed." : "";
  return {
    ok: false,
    isStopped: kind === "stopped",
    message: `${path}: ${message}${/[.!?]$/.test(message) ? "" : "."}${undo}`,
  };
}
