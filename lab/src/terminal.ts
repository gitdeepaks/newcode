import { withoutGitEnv } from "@newcode/shared";
import { backgroundsOf, type Colour } from "./colours";

/** A tmux server of the lab's own: never the one that the user works in. */
const SOCKET = `newcode-lab-${process.pid}`;

async function tmux(...args: string[]): Promise<string> {
  const proc = Bun.spawn(["tmux", "-L", SOCKET, "-f", "/dev/null", ...args], {
    env: withoutGitEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`tmux ${args[0]}: ${stderr.trim()}`);
  }
  return stdout;
}

export async function closeAllTerminals(): Promise<void> {
  // Fails if none was opened.
  await tmux("kill-server").catch(() => undefined);
}

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** Between the last letter and Enter, as a person's fingers have it. */
const HUMAN_PAUSE_MS = 150;

export class LabError extends Error {
  constructor(
    message: string,
    /** What was on the screen then. */
    readonly screen = "",
  ) {
    super(message);
  }
}

/** One newcode in a real terminal. */
export class Terminal {
  private constructor(private readonly name: string) {}

  static async open({
    name,
    command,
    cwd,
    env,
    width = 110,
    height = 36,
  }: {
    name: string;
    command: readonly string[];
    cwd: string;
    /** All that the program gets: nothing of the user's own. */
    env: Readonly<Record<string, string>>;
    width?: number;
    height?: number;
  }): Promise<Terminal> {
    const variables = Object.entries(env).map(([key, value]) =>
      quote(`${key}=${value}`),
    );
    // newcode asks tmux to copy, as it does for a user who works in one.
    const run = `env -i TMUX="$TMUX" ${variables.join(" ")} ${command.map(quote).join(" ")}`;
    await tmux(
      ...["new-session", "-d", "-s", name, "-c", cwd],
      ...["-x", String(width), "-y", String(height)],
      // The screen stays after the end, to be read.
      `${run}; echo "EXIT=$?"; exec sleep 3600`,
    );
    await tmux("set-option", "-t", name, "escape-time", "0");
    return new Terminal(name);
  }

  screen(): Promise<string> {
    return tmux("capture-pane", "-p", "-t", this.name);
  }

  /** The colour behind each cell, by row and column. */
  async backgrounds(): Promise<(Colour | null)[][]> {
    // -N keeps the spaces at the ends of lines, which have a colour too.
    return backgroundsOf(
      await tmux("capture-pane", "-p", "-e", "-N", "-t", this.name),
    );
  }

  /** Letters as they are, in one write. */
  async type(text: string): Promise<void> {
    await tmux("send-keys", "-t", this.name, "-l", "--", text);
  }

  /** Keys by tmux's names, such as `Enter`, `Escape`, `C-c` and `Up`. */
  async keys(...names: string[]): Promise<void> {
    for (const name of names) {
      await tmux("send-keys", "-t", this.name, name);
      await Bun.sleep(40);
    }
  }

  /** Letters and Enter in one write, faster than anyone types. */
  async typeAndEnter(text: string): Promise<void> {
    await tmux(
      ...["send-keys", "-t", this.name, "-l", "--", text, ";"],
      ...["send-keys", "-t", this.name, "Enter"],
    );
  }

  /** Types a message and sends it, as a person does. */
  async say(text: string): Promise<void> {
    await this.type(text);
    await Bun.sleep(HUMAN_PAUSE_MS);
    await this.keys("Enter");
  }

  async paste(text: string): Promise<void> {
    const buffer = `${this.name}-paste`;
    // Through a pipe: a command can't be that long.
    const load = Bun.spawn(
      ["tmux", "-L", SOCKET, "load-buffer", "-b", buffer, "-"],
      { env: withoutGitEnv(), stdin: new Blob([text]), stderr: "inherit" },
    );
    if ((await load.exited) !== 0) {
      throw new Error("tmux load-buffer failed");
    }
    await tmux("paste-buffer", "-p", "-d", "-b", buffer, "-t", this.name);
  }

  /** What the program copied last. */
  clipboard(): Promise<string> {
    return tmux("show-buffer");
  }

  async resize(width: number, height: number): Promise<void> {
    await tmux(
      ...["resize-window", "-t", this.name],
      ...["-x", String(width), "-y", String(height)],
    );
  }

  /** Waits until the screen shows it, and gives the screen. */
  async waitFor(what: string | RegExp, seconds = 10): Promise<string> {
    return this.until(
      (screen) =>
        typeof what === "string" ? screen.includes(what) : what.test(screen),
      `never showed ${what}`,
      seconds,
    );
  }

  /** Waits until the screen no longer shows it. */
  async waitUntilGone(what: string, seconds = 10): Promise<string> {
    return this.until(
      (screen) => !screen.includes(what),
      `still shows ${what}`,
      seconds,
    );
  }

  private async until(
    isTrue: (screen: string) => boolean,
    otherwise: string,
    seconds: number,
  ): Promise<string> {
    const end = performance.now() + seconds * 1_000;
    for (;;) {
      const screen = await this.screen();
      if (isTrue(screen)) {
        return screen;
      }
      if (performance.now() > end) {
        throw new LabError(`After ${seconds} s it ${otherwise}`, screen);
      }
      await Bun.sleep(80);
    }
  }

  /** The program's process id, below the shell that keeps the screen. */
  async pid(): Promise<number> {
    const shell = (
      await tmux("display-message", "-p", "-t", this.name, "#{pane_pid}")
    ).trim();
    const children = Bun.spawnSync(["pgrep", "-P", shell]).stdout.toString();
    return Number(children.trim().split("\n")[0]);
  }

  /** As `kill` does, without a chance to clean up unless it is a signal it hears. */
  async kill(signal: NodeJS.Signals = "SIGKILL"): Promise<void> {
    process.kill(await this.pid(), signal);
  }

  async waitForExit(seconds = 10): Promise<number> {
    const screen = await this.waitFor(/EXIT=\d+/, seconds);
    return Number(/EXIT=(\d+)/.exec(screen)?.[1]);
  }

  async close(): Promise<void> {
    await tmux("kill-session", "-t", this.name).catch(() => undefined);
  }
}
