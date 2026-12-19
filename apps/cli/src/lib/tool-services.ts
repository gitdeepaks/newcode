import { join } from "node:path";
import {
  createBackgroundCommands,
  createDiagnostics,
  recordProcesses,
  stopLeftovers,
} from "newcode-ai/client";
import { toast } from "../components/toast";
import { areChecksAllowed } from "../hooks/use-turn-checks";
import { getDataRoot } from "./config-paths";
import { runningTools } from "./running-tools";
import { sandbox } from "./sandbox";
import { workspaceRoot } from "./workspace-root";

/** What the agent left running, for this whole run of the CLI. */
export const backgroundCommands = createBackgroundCommands();

export const diagnostics = createDiagnostics({
  workspaceRoot,
  sandbox,
  mayRunProjectCode: areChecksAllowed,
});

/**
 * Stops what an earlier run left when it crashed, and keeps a record of this
 * one's commands. Returns what ends all that the tools still run: without it,
 * the CLI wouldn't close.
 */
export function startToolServices(): () => void {
  const dir = join(getDataRoot(), "processes");
  const stopRecording = recordProcesses(dir);
  void cleanUpLeftovers(dir);
  return () => {
    runningTools.stop();
    backgroundCommands.closeAll();
    diagnostics.close();
    // What was told to stop has a second to do so; the record stays until then.
    process.once("exit", stopRecording);
  };
}

async function cleanUpLeftovers(dir: string): Promise<void> {
  try {
    const stopped = await stopLeftovers(dir);
    if (stopped > 0) {
      toast.info(
        `Stopped ${stopped} ${stopped === 1 ? "command" : "commands"} left running`,
        { description: "newcode didn't close properly the last time." },
      );
    }
  } catch {
    // The next start tries again.
  }
}
