import { parseArgs } from "node:util";

export const USAGE = `Usage: newcode [--yolo]

  --yolo   Run commands without asking first. newcode still refuses a few,
           such as sudo, or deleting your home folder, and keeps commands
           in its sandbox. Only "sandbox": false in config.json turns
           that off.
  --help   Show this.`;

export type CliOptions = {
  /** Never ask for permission. */
  yolo: boolean;
  help: boolean;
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
      },
    });
    return { ...values, problem: null };
  } catch (error) {
    return {
      yolo: false,
      help: false,
      problem: error instanceof Error ? error.message : String(error),
    };
  }
}

export const cliOptions = parseCliOptions(process.argv.slice(2));
