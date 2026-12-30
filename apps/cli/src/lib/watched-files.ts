import type { FileProblem, FileTrust, UnreadFile } from "newcode-ai/client";
import { trustOf } from "newcode-ai/client";
import { useSyncExternalStore } from "react";
import { toast } from "../components/toast";
import { trustedDigests } from "./trusted-files";

/** Problems named in one notice. */
const NAMED_PROBLEMS = 3;

type LoadedFile = Parameters<typeof trustOf>[0] & { path: string };

export type Files<File> = {
  items: readonly (File & { trust: FileTrust })[];
  problems: readonly FileProblem[];
  /** Files that aren't read because of their folder. */
  unread: readonly UnreadFile[];
  /** Names that this run of newcode has listed, and that are gone. */
  gone: readonly string[];
  /** Whether they were read at all yet. */
  isRead: boolean;
};

/**
 * The files of one kind, commands or agents, as they were last read, for the
 * screens to follow. Says what is newly wrong with one.
 */
export function createWatchedFiles<File extends LoadedFile>({
  load,
  nameOf,
  one,
  many,
  allListedIn,
}: {
  load: () => Promise<{
    items: File[];
    problems: FileProblem[];
    unread: UnreadFile[];
  }>;
  nameOf: (file: File) => string;
  /** "A command file", and "command files" after a number. */
  one: string;
  many: string;
  /** Where the user finds the problems that a notice has no room for. */
  allListedIn: string;
}) {
  let current: Files<File> = {
    items: [],
    problems: [],
    unread: [],
    gone: [],
    isRead: false,
  };
  /** Every name that was listed. */
  const seenNames = new Set<string>();
  /** Problems that the user was told of, as long as they last. */
  let told: ReadonlySet<string> = new Set();
  let reads = 0;
  const listeners = new Set<() => void>();

  /** Reads them again. Whoever asks gets what this read found. */
  async function refresh(): Promise<Files<File>> {
    reads += 1;
    const read = reads;
    const { items, problems, unread } = await load();
    const listed = new Set([
      ...items.map(nameOf),
      // One without `.md` is about the folder.
      ...problems.flatMap(({ file }) =>
        file.endsWith(".md") ? [file.slice(0, -".md".length)] : [],
      ),
      ...unread.map(({ name }) => name),
    ]);
    for (const name of listed) {
      seenNames.add(name);
    }
    const files: Files<File> = {
      items: items.map((file) => ({
        ...file,
        trust: trustOf(file, trustedDigests(file.path)),
      })),
      problems,
      unread,
      gone: [...seenNames].filter((name) => !listed.has(name)),
      isRead: true,
    };
    // A later read has newer files. This one's caller still gets its own.
    if (read === reads && !Bun.deepEquals(files, current)) {
      const isFirst = read === 1;
      const before = new Set(current.problems.map(describeProblem));
      current = files;
      for (const listener of listeners) {
        listener();
      }
      tellProblems(files.problems, (problem) => isFirst || before.has(problem));
    } else if (read === reads) {
      tellProblems(files.problems, () => true);
    }
    return files;
  }

  /**
   * Says what is wrong, once. `isSettled`: a file that is only half written is
   * whole at the next look, and isn't worth a notice.
   */
  function tellProblems(
    problems: readonly FileProblem[],
    isSettled: (problem: string) => boolean,
  ) {
    // That the user's own is used instead is no fault to mend. The list says
    // so.
    const worthTelling = problems.filter(
      ({ kind }) => kind !== "hidden_by_user",
    );
    const added = worthTelling.filter((problem) => {
      const text = describeProblem(problem);
      return !told.has(text) && isSettled(text);
    });
    told = new Set(
      worthTelling
        .map((problem) => ({ problem, text: describeProblem(problem) }))
        .filter(
          ({ problem, text }) => told.has(text) || added.includes(problem),
        )
        .map(({ text }) => text),
    );
    if (added.length > 0) {
      showProblems(added);
    }
  }

  function showProblems(problems: readonly FileProblem[]) {
    const more = problems.length - NAMED_PROBLEMS;
    toast.warning(
      problems.length === 1
        ? `${one} can't be used`
        : `${problems.length} ${many} can't be used`,
      {
        id: many,
        description: [
          ...problems.slice(0, NAMED_PROBLEMS).map(describeProblem),
          ...(more > 0 ? [`And ${more} more, ${allListedIn}.`] : []),
        ].join("\n"),
        duration: 9000,
      },
    );
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    refresh,
    /** What the last look found. */
    current: () => current,
    use: () => useSyncExternalStore(subscribe, () => current),
  };
}

export const describeProblem = ({ path, message }: FileProblem) =>
  `${path}: ${message}`;

/** Whether there is a file for that name, or was one. */
export const isMissingFile = (
  name: string,
  { problems, unread, gone }: Omit<Files<unknown>, "items">,
): boolean =>
  gone.includes(name) || isUnusable(problemOf(name, { problems, unread }));

/** A file with a name of newcode's own takes nothing from that. */
const isUnusable = (problem: FileProblem | undefined) =>
  problem !== undefined && problem.kind !== "built_in_name";

/** Why `refresh` didn't list a file. */
export function whyMissing(
  name: string,
  { problems, unread, gone }: Omit<Files<unknown>, "items">,
) {
  const problem = problemOf(name, { problems, unread });
  if (problem !== undefined) {
    return describeProblem(problem);
  }
  return gone.includes(name)
    ? `${name}.md is gone.`
    : `There is no file ${name}.md.`;
}

/** What is wrong with a file, or with its folder. */
export const problemOf = (
  name: string,
  { problems, unread }: Pick<Files<unknown>, "problems" | "unread">,
): FileProblem | undefined =>
  problems.find(({ file }) => file === `${name}.md`) ??
  unread.find((file) => file.name === name)?.problem;

/** Under `--yolo` nobody is asked (ADR-0020). */
export const nobodyToAsk = (path: string) =>
  `You haven't said yes to ${path} as it is now, and with --yolo newcode doesn't ask. Start it without --yolo to read the file and answer.`;
