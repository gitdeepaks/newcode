/** How long a command gets to end by itself once it is told to. */
export const KILL_AFTER_MS = 1_000;

/** A process group this CLI holds, and ends when it ends itself. */
export type HeldGroup = {
  /** Asks all of it to end, and ends what is still there a second later. */
  stop(): void;
  /** Ends all of it at once, with what it left running. */
  kill(): void;
  /** Lets go of it, once it has exited: what it left running goes on. */
  release(): void;
};

export type ProcessGroup = HeldGroup & {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
};

/** Groups still held, so that none outlives the CLI. */
const held = new Set<number>();

type GroupWatcher = {
  onHold(id: number): void;
  onRelease(id: number): void;
};
const watchers = new Set<GroupWatcher>();

/** Follows which groups are held. Returns a function that ends it. */
export function watchGroups(watcher: GroupWatcher): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

/**
 * Starts a command in a process group of its own, so that stopping it also
 * stops the test workers and servers it started. It gets no input, and it has
 * no terminal to write to. Throws when there is no such program.
 */
export function startProcessGroup({
  argv,
  cwd,
  env,
}: {
  argv: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
}): ProcessGroup {
  const proc = Bun.spawn([...argv], {
    cwd,
    env: { ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  const { stdout, stderr, exited } = proc;
  return { stdout, stderr, exited, ...holdGroup(proc.pid) };
}

/** Holds the group of a process that was started detached. */
export function holdGroup(pid: number): HeldGroup {
  if (held.size === 0) {
    process.once("exit", killAll);
  }
  held.add(pid);
  for (const { onHold } of watchers) {
    onHold(pid);
  }
  let killTimer: ReturnType<typeof setTimeout> | undefined;

  function release() {
    clearTimeout(killTimer);
    if (!held.delete(pid)) {
      return;
    }
    for (const { onRelease } of watchers) {
      onRelease(pid);
    }
    if (held.size === 0) {
      process.off("exit", killAll);
    }
  }

  return {
    stop() {
      if (killTimer === undefined && held.has(pid)) {
        signalGroup(pid, "SIGTERM");
        killTimer = setTimeout(
          () => signalGroup(pid, "SIGKILL"),
          KILL_AFTER_MS,
        );
      }
    },
    kill() {
      // Not once it is let go: its number may be another program's by then.
      if (held.has(pid)) {
        signalGroup(pid, "SIGKILL");
        release();
      }
    },
    release,
  };
}

export function signalGroup(pid: number, name: "SIGTERM" | "SIGKILL") {
  try {
    // Windows has no process groups.
    process.kill(process.platform === "win32" ? pid : -pid, name);
  } catch {
    // It has ended.
  }
}

function killAll() {
  for (const pid of held) {
    signalGroup(pid, "SIGKILL");
    for (const { onRelease } of watchers) {
      onRelease(pid);
    }
  }
}

/** How long to wait for output after a command has ended. */
const LAST_OUTPUT_MS = 500;

/**
 * Reads both streams of a command as they come. `finished` resolves when it
 * has exited and its output is in; something it left running can hold the
 * output open for ever, so that isn't waited for.
 */
export function readOutput(
  { stdout, stderr, exited }: ProcessGroup,
  onChunk: (chunk: Uint8Array, stream: "stdout" | "stderr") => void,
): { finished: Promise<number>; close(): Promise<void> } {
  const readers = {
    stdout: stdout.getReader(),
    stderr: stderr.getReader(),
  };

  async function readAll(stream: "stdout" | "stderr") {
    try {
      for (;;) {
        const { done, value } = await readers[stream].read();
        if (done) {
          return;
        }
        onChunk(value, stream);
      }
    } catch {
      // Closed, or the command was killed.
    }
  }

  async function finish() {
    const reading = Promise.all([readAll("stdout"), readAll("stderr")]);
    const exitCode = await exited;
    await Promise.race([reading, Bun.sleep(LAST_OUTPUT_MS)]);
    return exitCode;
  }

  return {
    finished: finish(),
    async close() {
      await Promise.all(
        [readers.stdout, readers.stderr].map((reader) =>
          reader.cancel().catch(() => {}),
        ),
      );
    },
  };
}
