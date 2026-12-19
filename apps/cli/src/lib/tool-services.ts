import { createBackgroundCommands, createDiagnostics } from "newcode-ai/client";
import { areChecksAllowed } from "../hooks/use-turn-checks";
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

/** Ends all that the tools still run: without it, the CLI wouldn't close. */
export function closeToolServices(): void {
  runningTools.stop();
  backgroundCommands.closeAll();
  diagnostics.close();
}
