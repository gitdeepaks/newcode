import { join } from "node:path";
import {
  type CheckpointNotice,
  type Checkpoints,
  openCheckpoints,
} from "newcode-ai/client";
import { getDataRoot } from "./config-paths";
import { workspaceRoot } from "./workspace-root";

const open = new Map<string, Checkpoints>();

/**
 * A Session's snapshots. There is one for the whole process, because a tool
 * can still be running, and recording, after the user leaves the Session.
 */
export function getCheckpoints(
  sessionId: string,
  onNotice: (notice: CheckpointNotice) => void,
): Checkpoints {
  const known = open.get(sessionId);
  if (known !== undefined) {
    return known;
  }
  if (open.size === 0) {
    process.once("exit", closeAll);
  }
  const checkpoints = openCheckpoints({
    workspaceRoot,
    sessionId,
    dir: join(getDataRoot(), "checkpoints"),
    onNotice,
  });
  open.set(sessionId, checkpoints);
  return checkpoints;
}

function closeAll() {
  for (const checkpoints of open.values()) {
    checkpoints.close();
  }
}
