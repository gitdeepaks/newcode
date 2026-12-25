import { taskInput } from "../tools/specs";
import { SUBAGENT_LIMITS } from "./registry";

export type CallSchedule = ReturnType<typeof createCallSchedule>;

/**
 * Decides when each tool call of the main agent runs (ADR-0002). Neighbouring
 * `explore` tasks run together, a few at a time. Every other call waits until
 * all before it have ended, however they ended, and holds back all after it.
 *
 * Keep one for a Session: calls are ordered only against others in it.
 */
export function createCallSchedule({
  parallel = SUBAGENT_LIMITS.parallelExplores,
}: {
  parallel?: number;
} = {}) {
  /** Settles when the latest call that runs alone has ended. */
  let lastAlone: Promise<unknown> = Promise.resolve();
  /** The explores since then, which may still run. */
  let explores: Promise<unknown>[] = [];
  let freePlaces = parallel;
  const waiting: (() => void)[] = [];

  function takePlace(): Promise<void> {
    if (freePlaces > 0) {
      freePlaces -= 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiting.push(resolve));
  }

  /** The next in line gets it, if there is one. */
  function givePlace(): void {
    const next = waiting.shift();
    if (next === undefined) {
      freePlaces += 1;
    } else {
      next();
    }
  }

  async function runExplore<T>(
    after: Promise<unknown>,
    work: () => Promise<T>,
  ) {
    await after;
    await takePlace();
    try {
      return await work();
    } finally {
      givePlace();
    }
  }

  async function runAlone<T>(
    after: readonly Promise<unknown>[],
    work: () => Promise<T>,
  ) {
    await Promise.all(after);
    return work();
  }

  return {
    /** Runs `work` in its turn. Call it in the order the model wrote them. */
    run<T>(tool: string, input: unknown, work: () => Promise<T>): Promise<T> {
      if (isExplore(tool, input)) {
        const result = runExplore(lastAlone, work);
        explores.push(settled(result));
        return result;
      }
      const result = runAlone([lastAlone, ...explores], work);
      explores = [];
      lastAlone = settled(result);
      return result;
    },
  };
}

function isExplore(tool: string, input: unknown): boolean {
  return (
    tool === "task" && taskInput.safeParse(input).data?.agent === "explore"
  );
}

/** Resolves when it ends, also if that is with an error. */
function settled(result: Promise<unknown>): Promise<unknown> {
  return result.catch(() => {});
}
