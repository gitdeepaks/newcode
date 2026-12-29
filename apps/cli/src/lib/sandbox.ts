import { join } from "node:path";
import { createSandbox } from "newcode-ai/client";
import { configService } from "./config";
import { getCacheRoot, getConfigRoot, getDataRoot } from "./config-paths";
import { workspaceRoot } from "./workspace-root";

/** Where `bash` and Checks run, for this whole run of the CLI (ADR-0017). */
export const sandbox = createSandbox({
  workspace: workspaceRoot,
  enabled: configService.isSandboxOn(),
  cacheDir: join(getCacheRoot(), "sandbox"),
  ownDirs: [getConfigRoot(), getDataRoot()],
  userDir: getConfigRoot(),
});

/** For the start of every Session when commands run as they are. */
export const noSandboxWarning = sandbox.isOn
  ? null
  : `No sandbox: ${sandbox.reason}. Commands run with all your access, so newcode asks before any that isn't known to only read.`;
