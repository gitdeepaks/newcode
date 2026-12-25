import { parseArgs } from "node:util";
import { buildVersion } from "./build-env";

/** The release tag it was built from; only release builds have one. */
export const VERSION = `newcode ${buildVersion ?? "development build"}`;

export const USAGE = `${VERSION}

Usage: newcode [--yolo]

  --yolo          Run commands without asking first. newcode still refuses a
                  few, such as sudo, or deleting your home folder, and keeps
                  commands in its sandbox. Only "sandbox": false in
                  config.json turns that off.
  -v, --version   Show the version.
  -h, --help      Show this.`;

export type CliOptions = {
  /** Never ask for permission. */
  yolo: boolean;
  help: boolean;
  version: boolean;
  /** What is wrong with the arguments, for the user. */
  problem: string | null;
};

export function parseCliOptions(args: string[]): CliOptions {
  try {
    const { values } = parseArgs({
      args,
      options: {
        yolo: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
    return { ...values, problem: null };
  } catch (error) {
    return {
      yolo: false,
      help: false,
      version: false,
      problem: error instanceof Error ? error.message : String(error),
    };
  }
}

export const cliOptions = parseCliOptions(process.argv.slice(2));
