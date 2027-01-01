import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { outsideProgram } from "./outside-program";
import { KILL_AFTER_MS, signalGroup, watchGroups } from "./process-group";

/**
 * A process, for good: the system gives its number to another program once it
 * has ended, but that one has started later.
 */
const processSchema = z.object({
  // 0 and 1 are no program's of ours, and a signal to them reaches others.
  pid: z.number().int().min(2),
  /** In milliseconds, to the second. */
  startedAt: z.number(),
});
type KnownProcess = z.infer<typeof processSchema>;

const recordSchema = z.object({
  /** The CLI that wrote this. */
  cli: processSchema,
  groups: z.array(
    z.object({
      id: processSchema.shape.pid,
      /** Those seen in it. The first ones can end before the others. */
      processes: z.array(processSchema),
    }),
  ),
});
type ProcessRecord = z.infer<typeof recordSchema>;

/** When to look at what a command has started, and how often from then on. */
const LOOK_MS = [1_000, 10_000] as const;
/** The system gives start times to the second, and can be off by one. */
const SAME_START_MS = 2_000;

/**
 * A program with the number of a CLI counts as that CLI unless it started
 * this much later. Wrong one way, leftovers wait for another start; wrong the
 * other way, because the clock was set, a CLI would lose what it runs.
 */
const LATER_PROGRAM_MS = 60 * 60 * 1_000;

/**
 * Keeps a file in `dir` with the commands this CLI runs now. A CLI that ends
 * by itself stops them; after a crash or a `kill -9` the next one finds them
 * here, for `stopLeftovers`. Returns a function that ends it.
 */
export function recordProcesses(dir: string): () => void {
  const file = path.join(dir, `${process.pid}.json`);
  const cli = {
    pid: process.pid,
    startedAt: Date.now() - process.uptime() * 1_000,
  };
  const groups = new Map<number, KnownProcess[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function save() {
    try {
      if (groups.size === 0) {
        rmSync(file, { force: true });
        return;
      }
      const record: ProcessRecord = {
        cli,
        groups: [...groups].map(([id, processes]) => ({ id, processes })),
      };
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // Whole or not at all: a crash can come at any moment.
      writeFileSync(`${file}.new`, JSON.stringify(record), { mode: 0o600 });
      renameSync(`${file}.new`, file);
    } catch {
      // A full disk, say. Commands work without it.
    }
  }

  async function look() {
    const running = await listProcesses();
    for (const id of groups.keys()) {
      const seen = running.filter(({ group }) => group === id);
      if (seen.length > 0) {
        groups.set(
          id,
          seen.map(({ pid, startedAt }) => ({ pid, startedAt })),
        );
      }
    }
    save();
    lookIn(LOOK_MS[1]);
  }

  function lookIn(ms: number) {
    clearTimeout(timer);
    if (groups.size > 0) {
      timer = setTimeout(() => void look(), ms);
      timer.unref();
    }
  }

  const unwatch = watchGroups({
    onHold(id) {
      groups.set(id, [{ pid: id, startedAt: Date.now() }]);
      save();
      lookIn(LOOK_MS[0]);
    },
    onRelease(id) {
      groups.delete(id);
      save();
    },
  });

  return () => {
    unwatch();
    clearTimeout(timer);
    groups.clear();
    save();
  };
}

/**
 * Stops what CLIs that crashed or were killed left running, by the files in
 * `dir`. Gives how many commands that were. It leaves alone what another CLI
 * runs now, and whatever it can't tell is newcode's.
 */
export async function stopLeftovers(dir: string): Promise<number> {
  const records = readRecords(dir);
  if (records.length === 0) {
    return 0;
  }
  const running = await listProcesses();
  if (running.length === 0) {
    // It can't be told here, so the files stay.
    return 0;
  }
  const abandoned = records.filter(
    ({ record }) =>
      record === null ||
      !running.some(
        ({ pid, startedAt }) =>
          pid === record.cli.pid &&
          startedAt < record.cli.startedAt + LATER_PROGRAM_MS,
      ),
  );
  const groups = abandoned.flatMap(({ record }) => record?.groups ?? []);
  const left = groups.filter((group) => isLeft(group, running));
  for (const { id } of left) {
    signalGroup(id, "SIGTERM");
  }
  if (left.length > 0) {
    await Bun.sleep(KILL_AFTER_MS);
    const after = await listProcesses();
    for (const group of left.filter((each) => isLeft(each, after))) {
      signalGroup(group.id, "SIGKILL");
    }
  }
  // Last, so that a CLI killed right now leaves them for the next.
  for (const { file } of abandoned) {
    rmSync(file, { force: true });
  }
  return left.length;
}

/** Whether one of a group's own processes is still in it. */
function isLeft(
  { id, processes }: ProcessRecord["groups"][number],
  running: readonly RunningProcess[],
): boolean {
  return running.some(
    (each) =>
      each.group === id && processes.some((known) => isSame(each, known)),
  );
}

function isSame(a: KnownProcess, b: KnownProcess): boolean {
  return (
    a.pid === b.pid && Math.abs(a.startedAt - b.startedAt) <= SAME_START_MS
  );
}

/** Null for a file that can't be read, which is of no use to anyone. */
function readRecords(
  dir: string,
): { file: string; record: ProcessRecord | null }[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const file = path.join(dir, name);
      try {
        return {
          file,
          record: recordSchema.parse(JSON.parse(readFileSync(file, "utf8"))),
        };
      } catch {
        return { file, record: null };
      }
    });
}

type RunningProcess = KnownProcess & { group: number };

/** Every process there is; empty where the system can't say, as on Windows. */
async function listProcesses(): Promise<RunningProcess[]> {
  try {
    const { argv, env } = outsideProgram(
      ["ps", "-A", "-o", "pid=,pgid=,stat=,lstart="],
      // The start as `Sat Dec 19 14:02:30 2026`, whatever the user's settings.
      { PATH: process.env.PATH, LC_ALL: "C", TZ: "UTC" },
    );
    const ps = Bun.spawn(argv, {
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const text = await new Response(ps.stdout).text();
    return text.split("\n").flatMap((line) => {
      const found = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
      const [, pid, group, stat = "", start] = found ?? [];
      const startedAt = Date.parse(`${start} UTC`);
      // One that has ended, and whose parent hasn't noticed, is a zombie.
      return Number.isNaN(startedAt) || stat.startsWith("Z")
        ? []
        : [{ pid: Number(pid), group: Number(group), startedAt }];
    });
  } catch {
    return [];
  }
}
