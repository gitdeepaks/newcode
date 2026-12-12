/**
 * The ripgrep to run: the one shipped with newcode, so `grep` works on
 * machines without it. Its package throws on import where it has no build for
 * the platform; whatever `rg` is on the PATH is then the last resort.
 */
export async function ripgrepPath(): Promise<string> {
  try {
    const { rgPath } = await import("@vscode/ripgrep");
    return rgPath;
  } catch {
    return "rg";
  }
}
