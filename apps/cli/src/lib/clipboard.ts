import type { CliRenderer } from "@opentui/core";

/** Whether it could be copied, as far as anyone can tell. */
export async function copyText(
  renderer: CliRenderer,
  text: string,
): Promise<boolean> {
  // tmux keeps what a program copies from the terminal, so it is asked itself.
  // `-w` gives it to the terminal too.
  return process.env.TMUX === undefined
    ? renderer.copyToClipboardOSC52(text)
    : copyWithTmux(text);
}

async function copyWithTmux(text: string): Promise<boolean> {
  try {
    const tmux = Bun.spawn(["tmux", "load-buffer", "-w", "-"], {
      stdin: new Blob([text]),
      stdout: "ignore",
      stderr: "ignore",
      timeout: 2_000,
    });
    return (await tmux.exited) === 0;
  } catch {
    return false;
  }
}
