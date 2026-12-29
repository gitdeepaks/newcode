import {
  createPermissions,
  type PermissionAnswer,
  type PermissionRequest,
  type Permissions,
} from "newcode-ai/client";
import { createElement, useMemo } from "react";
import { useDialog } from "../components/dialog";
import { PermissionDialog } from "../components/permission-dialog";
import { cliOptions } from "../lib/cli-options";
import { configService } from "../lib/config";
import { getConfigRoot, getDataRoot } from "../lib/config-paths";
import { trustedPrograms, trustPrograms } from "../lib/git-programs";
import { addRules, allRules } from "../lib/permissions";
import { sandbox } from "../lib/sandbox";
import { workspaceRoot } from "../lib/workspace-root";

let questionCount = 0;

/** Asks the user before the agent does something that can't be undone. */
export function usePermissions(sessionId: string): Permissions {
  const { openDialog } = useDialog();

  return useMemo(() => {
    function ask(request: PermissionRequest): Promise<PermissionAnswer> {
      return new Promise((resolve) => {
        questionCount += 1;
        openDialog({
          title: "Permission needed",
          content: createElement(PermissionDialog, {
            // Each is a dialog of its own, so no answer can go to another.
            key: questionCount,
            request,
            onAnswer: resolve,
          }),
        });
      });
    }

    return createPermissions({
      workspaceRoot,
      rules: () => allRules(sessionId),
      ask,
      remember: (scope, rules) => addRules(scope, sessionId, rules),
      trustedPrograms: () => trustedPrograms(sessionId),
      trustPrograms: (scope, programs) =>
        trustPrograms(scope, sessionId, programs),
      neverAsks: cliOptions.yolo,
      ownDirs: [getConfigRoot(), getDataRoot()],
      userDir: getConfigRoot(),
      getPassEnv: configService.getPassEnv,
      sandboxed: sandbox.isOn,
    });
  }, [sessionId, openDialog]);
}
