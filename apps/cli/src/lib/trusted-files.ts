import { realpathSync } from "node:fs";
import type { FileTrust, TrustAnswer } from "newcode-ai/client";
import { toast } from "../components/toast";
import { configService } from "./config";
import { workspaceRoot } from "./workspace-root";

/** Before a description in a list, which a stranger may have written. */
export const TRUST_MARKS: Record<FileTrust, string> = {
  own: "",
  trusted: "[project] ",
  new: "[project, new] ",
  changed: "[project, changed] ",
};

const workspace = realpathSync(workspaceRoot);

/** What holds until newcode closes, by the file's path. */
const sessionDigests = new Map<string, string>();

export type TrustedFile = { path: string; scope: "session" | "project" };

/** The texts of a project's file that the user has said yes to (ADR-0020). */
export function trustedDigests(path: string): string[] {
  return [
    configService.getTrustedFiles(workspace)[path],
    sessionDigests.get(path),
  ].filter((digest) => digest !== undefined);
}

export function trustFile(
  { path, digest }: { path: string; digest: string },
  answer: Exclude<TrustAnswer, "no">,
) {
  if (answer === "session") {
    sessionDigests.set(path, digest);
    return;
  }
  try {
    configService.setTrustedFile(workspace, path, digest);
  } catch {
    sessionDigests.set(path, digest);
    toast.warning("Your answer could not be saved", {
      description:
        "It holds until you close newcode. Check that its config.json is valid and writable.",
      duration: 9000,
    });
  }
}

export function trustedFiles(): TrustedFile[] {
  return [
    ...[...sessionDigests.keys()].map((path) => ({
      path,
      scope: "session" as const,
    })),
    ...Object.keys(configService.getTrustedFiles(workspace)).map((path) => ({
      path,
      scope: "project" as const,
    })),
  ];
}

/** Makes newcode ask again. */
export function forgetFile({ path, scope }: TrustedFile) {
  if (scope === "session") {
    sessionDigests.delete(path);
    return;
  }
  try {
    configService.setTrustedFile(workspace, path, null);
  } catch {
    toast.error("It could not be taken back", {
      description: "Check that newcode's config.json is valid and writable.",
      duration: 9000,
    });
  }
}
