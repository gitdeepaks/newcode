import { realpathSync } from "node:fs";
import type { ProgramSetting } from "newcode-ai/client";
import { toast } from "../components/toast";
import { configService } from "./config";
import { workspaceRoot } from "./workspace-root";

const workspace = realpathSync(workspaceRoot);

/** What holds until newcode closes. */
let sessionPrograms: readonly ProgramSetting[] = [];

export type TrustedProgram = {
  setting: ProgramSetting;
  scope: "session" | "project";
};

/** Programs in the project's git settings that the user said yes to. */
export function trustedPrograms(): TrustedProgram[] {
  return [
    ...sessionPrograms.map((setting) => ({
      setting,
      scope: "session" as const,
    })),
    ...configService.getTrustedPrograms(workspace).map((setting) => ({
      setting,
      scope: "project" as const,
    })),
  ];
}

const without = (
  programs: readonly ProgramSetting[],
  others: readonly ProgramSetting[],
) =>
  programs.filter(
    ({ digest }) => !others.some((other) => other.digest === digest),
  );

export function trustPrograms(
  scope: TrustedProgram["scope"],
  added: readonly ProgramSetting[],
) {
  if (scope === "project") {
    try {
      const saved = configService.getTrustedPrograms(workspace);
      configService.setTrustedPrograms(workspace, [
        ...without(saved, added),
        ...added,
      ]);
      return;
    } catch {
      toast.warning("Your answer could not be saved", {
        description:
          "It holds until you close newcode. Check that its config.json is valid and writable.",
        duration: 9000,
      });
    }
  }
  sessionPrograms = [...without(sessionPrograms, added), ...added];
}

/** Makes newcode ask again. */
export function forgetProgram({ setting, scope }: TrustedProgram) {
  if (scope === "session") {
    sessionPrograms = without(sessionPrograms, [setting]);
    return;
  }
  try {
    configService.setTrustedPrograms(
      workspace,
      without(configService.getTrustedPrograms(workspace), [setting]),
    );
  } catch {
    toast.error("It could not be taken back", {
      description: "Check that newcode's config.json is valid and writable.",
      duration: 9000,
    });
  }
}
