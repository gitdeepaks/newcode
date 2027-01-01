import { outsideProgram } from "newcode-ai/client";
import open from "open";

/** Opens an address in the user's browser. Throws where there is none. */
export async function openInBrowser(address: string): Promise<void> {
  const isWindows =
    process.platform === "win32" || process.env.WSL_DISTRO_NAME !== undefined;
  if (isWindows) {
    await open(address);
    return;
  }
  // Not through the package: it starts the program by its name.
  const { argv, env } = outsideProgram(
    [process.platform === "darwin" ? "open" : "xdg-open", address],
    process.env,
  );
  Bun.spawn(argv, {
    env,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  }).unref();
}
