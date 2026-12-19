import {
  type ProcessGroup,
  readOutput,
  startProcessGroup,
} from "../processes/process-group";
import type { BashOutputOutput } from "./specs";

/** Output the agent hasn't read yet; the oldest goes first. */
const MAX_UNREAD_CHARS = 64 * 1024;
const MAX_RUNNING = 10;
const POLL_MS = 25;
/** Once there is output, how long to wait for the lines that follow it. */
const SETTLE_MS = 100;

type Waiting = { waitMs: number; signal?: AbortSignal | undefined };

type Command = {
  group: ProcessGroup;
  close(): Promise<void>;
  unread: string;
  hasLost: boolean;
  /** Null while it runs. */
  exitCode: number | null;
};

/**
 * The commands the agent left running, such as a dev server, by the id it
 * reads their output with. They go on until they end, are stopped, or
 * `closeAll` is called; none outlives the CLI.
 */
export type BackgroundCommands = ReturnType<typeof createBackgroundCommands>;

export function createBackgroundCommands() {
  const commands = new Map<string, Command>();

  function find(id: string): Command {
    const command = commands.get(id);
    if (command === undefined) {
      throw new Error(
        `No background command ${id}. Commands stop when newcode closes; start it again with bash if you need it.`,
      );
    }
    return command;
  }

  function take(command: Command): BashOutputOutput {
    const { unread, hasLost, exitCode } = command;
    command.unread = "";
    command.hasLost = false;
    return {
      output: unread,
      running: exitCode === null,
      exitCode,
      truncated: hasLost,
    };
  }

  return {
    /** Starts one and gives its id. */
    start(run: Parameters<typeof startProcessGroup>[0]): string {
      const running = [...commands.values()].filter(
        ({ exitCode }) => exitCode === null,
      );
      if (running.length >= MAX_RUNNING) {
        throw new Error(
          `${MAX_RUNNING} background commands are running already. Stop one first with bash_output and stop: true.`,
        );
      }
      const group = startProcessGroup(run);
      const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
      const reading = readOutput(group, (chunk, stream) => {
        const text =
          command.unread + decoders[stream].decode(chunk, { stream: true });
        command.unread = text.slice(-MAX_UNREAD_CHARS);
        command.hasLost ||= text.length > MAX_UNREAD_CHARS;
      });
      const command: Command = {
        group,
        close: reading.close,
        unread: "",
        hasLost: false,
        exitCode: null,
      };
      void reading.finished.then((exitCode) => {
        command.exitCode = exitCode;
        group.kill();
        return reading.close();
      });
      // Not a counter: an id from before a restart must not find another.
      const id = crypto.randomUUID().slice(0, 8);
      commands.set(id, command);
      return id;
    },

    /** Waits for it to end, for at most `waitMs`; then what it printed. */
    async waitForEnd(
      id: string,
      { waitMs, signal }: Waiting,
    ): Promise<BashOutputOutput> {
      const command = find(id);
      await until(() => command.exitCode !== null, { waitMs, signal });
      return take(command);
    },

    /** What it printed since the last read, waiting for some if asked to. */
    async read(
      id: string,
      { waitMs, signal }: Waiting,
    ): Promise<BashOutputOutput> {
      const command = find(id);
      const hasNews = () => command.unread !== "" || command.exitCode !== null;
      if (!hasNews() && waitMs > 0) {
        await until(hasNews, { waitMs, signal });
        await until(() => command.exitCode !== null, {
          waitMs: SETTLE_MS,
          signal,
        });
      }
      return take(command);
    },

    async stop(id: string): Promise<BashOutputOutput> {
      const command = find(id);
      command.group.stop();
      // Longer than it takes to end what doesn't stop when asked.
      await until(() => command.exitCode !== null, { waitMs: 5_000 });
      return take(command);
    },

    /** Ends them all at once: the CLI is closing. */
    closeAll(): void {
      for (const { group, close } of commands.values()) {
        group.kill();
        void close();
      }
      commands.clear();
    },
  };
}

async function until(
  isDone: () => boolean,
  { waitMs, signal }: Waiting,
): Promise<void> {
  const deadline = performance.now() + waitMs;
  while (
    !isDone() &&
    signal?.aborted !== true &&
    performance.now() < deadline
  ) {
    await Bun.sleep(POLL_MS);
  }
}
