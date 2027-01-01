import { outsideProgram } from "../processes/outside-program";
/**
 * The ripgrep to run: the one shipped with newcode, so `grep` works on
 * machines without it. Its package throws on import where it has no build for
 * the platform; an `rg` on the PATH is then the last resort. Throws when there is none that
 * newcode can start.
 */
export async function ripgrepPath(): Promise<string> {
  try {
    const { rgPath } = await import("@vscode/ripgrep");
    return rgPath;
  } catch {
    const [rg = "rg"] = outsideProgram(["rg"], process.env).argv;
    return rg;
  }
}
