import { randomUUID } from "node:crypto";
import { existsSync, realpathSync, rmSync } from "node:fs";
import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { type CleanUpLimits, cleanUpCheckpoints } from "./clean-up";
import { isOnDisk, removeFile, restoreFile } from "./disk-files";
import {
  type Fate,
  fileNameFor,
  type Journal,
  journalsDir,
  type Recording,
  readJournal,
  reposDir,
  saveJournal,
  type Turn,
} from "./journal";
import {
  type FileChange,
  type FileState,
  hasGit,
  openShadowRepo,
  type ShadowRepo,
  type Snapshot,
  type SnapshotLimits,
  TooMuchToRecordError,
} from "./shadow-repo";
import { filesChangedBy } from "./tool-files";
import { listFiles, listTurns, type UndoNote } from "./undo-note";

export type CheckpointLimits = SnapshotLimits &
  CleanUpLimits & {
    /** Repositories inside the Workspace that get snapshots too. */
    maxNestedRepos: number;
  };

const MB = 1024 * 1024;

export const CHECKPOINT_LIMITS: CheckpointLimits = {
  // Without git: there, the first snapshot has to read every file.
  maxFiles: 10_000,
  maxBytes: 500 * MB,
  maxFileBytes: 50 * MB,
  maxNestedRepos: 10,
  maxAgeMs: 7 * 24 * 60 * 60 * 1000,
  maxTotalBytes: 1024 * MB,
  // Longer than any tool runs.
  graceMs: 10 * 60 * 1000,
};

/** Clean up at most this often, unless this much was recorded since. */
const CLEAN_UP_EVERY_MS = 60 * 60 * 1000;
const CLEAN_UP_AFTER_BYTES = 100 * MB;
const RESTORE_BATCH_BYTES = 64 * MB;

/** Why undo covers less than everything; said once each. */
export type CheckpointNotice =
  /** Git isn't installed, so nothing can be undone. */
  | "no-git"
  /** Too much to record: only files our own tools name are covered. */
  | "named-files-only"
  /** A snapshot failed. */
  | "snapshot-failed";

/** Nothing was done yet: some files changed since they were left. */
type ChangedSince = {
  outcome: "changed-since";
  /** How the message of the oldest Turn starts. */
  prompt: string;
  /** How many Turns it would go through. */
  turns: number;
  changed: string[];
  /** How many files can still be put back. */
  undoable: number;
};

/** What putting files back did to each of them. */
type Fates = {
  restored: string[];
  deleted: string[];
  /** Changed since, so left alone. */
  kept: string[];
  /** Couldn't be written or deleted, for example for want of permission. */
  failed: string[];
};

export type UndoResult =
  | { outcome: "nothing-to-undo" }
  | { outcome: "no-git" }
  | ChangedSince
  | {
      outcome: "undone";
      /** How the message of the oldest Turn undone starts. */
      prompt: string;
      turns: number;
      restored: string[];
      deleted: string[];
      /** Changed since, so left alone. */
      kept: string[];
      /** Couldn't be written or deleted, for example for want of permission. */
      failed: string[];
      /** What changed and isn't covered, such as files that are too big. */
      uncovered: string[];
      /** Some of what the Turn changed may be missing from the lists. */
      incomplete: boolean;
      /** Commits that are still there, newest first. */
      commits: string[];
    };

/** `/redo`: the files of the latest undo, back to how the agent left them. */
export type RedoResult =
  | { outcome: "nothing-to-redo" }
  | { outcome: "no-git" }
  | ChangedSince
  | ({
      outcome: "redone";
      /** How the message of the oldest Turn redone starts. */
      prompt: string;
      turns: number;
      /** The undo wasn't fully recorded, so some files may stay undone. */
      incomplete: boolean;
    } & Fates);

/** A Turn that changed files, for the user to pick one. */
export type TurnSummary = {
  /** The user's message that started it; null for older Turns. */
  messageId: string | null;
  prompt: string;
  /**
   * Set when that message was never sent, with the id of the one before it.
   */
  unsent: { after: string | null } | null;
  startedAt: number;
  /** Files it left different, and those it changed that aren't covered. */
  files: string[];
  undone: boolean;
};

/** One file a Turn changed, as a unified diff. */
export type FileDiff = {
  /** From the Workspace root. */
  path: string;
  status: "added" | "modified" | "deleted";
  /** Null when it can't be shown: binary, too big, or no longer recorded. */
  patch: string | null;
};

export type TurnDiff = {
  prompt: string;
  undone: boolean;
  files: FileDiff[];
  /** What changed and isn't recorded, such as files that are too big. */
  uncovered: string[];
};

/** What a Turn has changed so far. */
export type TurnChanges = {
  /** Differs from one Turn to the next. */
  turnId: string;
  /** From the Workspace root, without those that are back as they were. */
  files: string[];
  /** Whether `bash` may have changed files that nothing recorded. */
  mayHaveMissed: boolean;
  /** Grows with every tool call that changed something, or may have. */
  version: number;
};

export type Checkpoints = ReturnType<typeof openCheckpoints>;

/** One snapshot of every repository that is covered. */
type Snapshots = {
  /** False when it only holds the files our own tools named. */
  coversAll: boolean;
  byRepo: ReadonlyMap<string, Snapshot>;
};
type Change = FileChange & { repo: string };
/** Whether a file is in `state`, on disk or in a plan. */
type IsAt = (file: string, state: FileState) => Promise<boolean>;

/**
 * Records what the agent's tools change in a Session, Turn by Turn, and puts
 * it back. Everything is kept under `dir`, so it outlives the process.
 */
export function openCheckpoints({
  workspaceRoot,
  sessionId,
  dir,
  onNotice = () => {},
  limits = CHECKPOINT_LIMITS,
  now = Date.now,
}: {
  workspaceRoot: string;
  sessionId: string;
  /** Private to the user, because it holds copies of their files. */
  dir: string;
  onNotice?: (notice: CheckpointNotice) => void;
  limits?: CheckpointLimits;
  now?: () => number;
}) {
  const root = realpathSync(workspaceRoot);
  const workspaceDir = path.join(dir, fileNameFor(root));
  const journalFile = path.join(
    journalsDir(workspaceDir),
    `${fileNameFor(sessionId)}.json`,
  );
  const journal: Journal = readJournal(journalFile);
  const repos = new Map<string, ShadowRepo>();
  const named = new Map<string, Set<string>>();
  const noticed = new Set<CheckpointNotice>();
  const isEnabled = hasGit();
  let isCoveringAll =
    !isWithin(root, path.resolve(dir)) && !isWithin(root, homedir());
  /** Too many, or too big. */
  const skippedRepos = new Set<string>();
  let turn: Turn | null = null;
  /** The note that the current Turn's message took along. */
  let takenNote: Pick<Journal, "untold" | "untoldTurns"> | null = null;
  /** By Turn: what its tools named, for when a snapshot can't tell. */
  const unrecordedByTurn = new Map<
    string,
    { files: string[]; anything: boolean }[]
  >();
  let bytesSinceCleanUp = 0;
  let queue: Promise<unknown> = Promise.resolve();

  /** One at a time, so an undo waits for a tool that is still running. */
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  function notice(kind: CheckpointNotice): void {
    if (!noticed.has(kind)) {
      noticed.add(kind);
      onNotice(kind);
    }
  }

  async function repoAt(repo: string): Promise<ShadowRepo> {
    const open = repos.get(repo);
    if (open !== undefined) {
      return open;
    }
    await mkdir(reposDir(workspaceDir), { recursive: true, mode: 0o700 });
    // It may have been there before, with other permissions.
    await chmod(dir, 0o700);
    const opened = await openShadowRepo({
      root: path.join(root, repo),
      dir: path.join(reposDir(workspaceDir), fileNameFor(repo)),
      limits,
      startFromUserIndex: isCoveringAll,
    });
    repos.set(repo, opened);
    return opened;
  }

  function closeRepos(): void {
    for (const { indexFile } of repos.values()) {
      rmSync(indexFile, { force: true });
    }
    repos.clear();
  }

  /** The repository each file is in, going by what is on disk. */
  function byRepository(files: readonly string[]): Map<string, string[]> {
    const byRepo = new Map<string, string[]>();
    for (const file of files) {
      let repo = path.posix.dirname(file);
      while (repo !== "." && !existsSync(path.join(root, repo, ".git"))) {
        repo = path.posix.dirname(repo);
      }
      const key = repo === "." ? "" : repo;
      const known = byRepo.get(key) ?? [];
      known.push(key === "" ? file : file.slice(key.length + 1));
      byRepo.set(key, known);
    }
    return byRepo;
  }

  /**
   * Records the Workspace, `files` included even if they are ignored. Those
   * stay covered for the rest of the Session.
   */
  async function takeSnapshot(
    files: ReadonlyMap<string, readonly string[]>,
  ): Promise<Snapshots> {
    for (const [repo, paths] of files) {
      named.set(repo, new Set([...(named.get(repo) ?? []), ...paths]));
    }
    if (isCoveringAll) {
      try {
        return { coversAll: true, byRepo: await snapshotAll() };
      } catch (error) {
        if (!(error instanceof TooMuchToRecordError)) {
          throw error;
        }
        isCoveringAll = false;
        closeRepos();
      }
    }
    notice("named-files-only");
    const workspace = await repoAt("");
    const snapshot = await workspace.snapshotFiles(
      [...named].flatMap(([repo, paths]) =>
        [...paths].map((file) => joinPath(repo, file)),
      ),
    );
    bytesSinceCleanUp += snapshot.bytes;
    return { coversAll: false, byRepo: new Map([["", snapshot]]) };
  }

  async function snapshotAll(): Promise<Snapshots["byRepo"]> {
    const snapshots = new Map<string, Snapshot>();
    const waiting = ["", ...named.keys()];
    while (waiting.length > 0) {
      const repo = waiting.shift() ?? "";
      const isGone = repo !== "" && !existsSync(path.join(root, repo, ".git"));
      if (snapshots.has(repo) || skippedRepos.has(repo) || isGone) {
        continue;
      }
      if (snapshots.size > limits.maxNestedRepos) {
        skippedRepos.add(repo);
        continue;
      }
      try {
        const shadow = await repoAt(repo);
        const snapshot = await shadow.snapshot([...(named.get(repo) ?? [])]);
        snapshots.set(repo, snapshot);
        bytesSinceCleanUp += snapshot.bytes;
        waiting.push(...snapshot.nested.map((path) => joinPath(repo, path)));
      } catch (error) {
        if (repo === "" || !(error instanceof TooMuchToRecordError)) {
          throw error;
        }
        skippedRepos.add(repo);
      }
    }
    return snapshots;
  }

  async function compare(
    { byRepo: before }: Snapshots,
    { byRepo: after }: Snapshots,
  ): Promise<{
    recording: Recording;
    uncovered: string[];
    headMoves: Turn["headMoves"];
  }> {
    const recording: Recording = { trees: [], changes: [] };
    const uncovered: string[] = [];
    const headMoves: Turn["headMoves"] = [];
    for (const repo of new Set([...before.keys(), ...after.keys()])) {
      const from = before.get(repo);
      const to = after.get(repo);
      if (from === undefined || to === undefined) {
        uncovered.push(`${repo}/`);
        continue;
      }
      const shadow = await repoAt(repo);
      const changes = await shadow.changesBetween(from, to);
      if (changes.length > 0) {
        recording.trees.push({ repo, before: from.tree, after: to.tree });
        recording.changes.push(
          ...changes.map((change) => ({ ...change, repo })),
        );
      }
      for (const file of new Set([
        ...from.tooBig.keys(),
        ...to.tooBig.keys(),
      ])) {
        if (from.tooBig.get(file) !== to.tooBig.get(file)) {
          uncovered.push(joinPath(repo, file));
        }
      }
      if (to.head !== null && from.head !== to.head) {
        headMoves.push({ repo, from: from.head, to: to.head });
      }
    }
    return { recording, uncovered, headMoves };
  }

  /** The Turn in the journal, which a clean-up may have read again. */
  function inJournal(of: Turn): Turn {
    const known = journal.turns.find(({ id }) => id === of.id);
    if (known !== undefined) {
      return known;
    }
    journal.turns.push(of);
    return of;
  }

  const save = () => saveJournal(journalFile, journal);

  async function cleanUpIfDue(): Promise<void> {
    const marker = path.join(dir, "cleaned-up");
    const last = await stat(marker).catch(() => null);
    const isDue =
      last === null ||
      now() - last.mtimeMs > CLEAN_UP_EVERY_MS ||
      bytesSinceCleanUp > CLEAN_UP_AFTER_BYTES;
    if (isDue) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(marker, "");
      await cleanUp();
    }
  }

  async function cleanUp(): Promise<void> {
    bytesSinceCleanUp = 0;
    await cleanUpCheckpoints({
      dir,
      ownJournal: journalFile,
      limits,
      now: now(),
    });
    journal.turns = readJournal(journalFile).turns;
  }

  /** Adds what changed since `before`; false if that isn't everything. */
  async function recordCall(
    entry: Turn,
    before: Snapshots,
    { files, anything }: { files: string[]; anything: boolean },
  ): Promise<boolean> {
    const byRepo = byRepository(files);
    const after = await takeSnapshot(byRepo);
    if (before.coversAll !== after.coversAll) {
      // Too much to record now: there is nothing to compare with.
      return false;
    }
    const { recording, uncovered, headMoves } = await compare(before, after);
    // A file tool changes only what it names. The rest was saved by somebody
    // else while it ran: the user, or another newcode.
    const names = new Set(files.map(sameName));
    const isOurs = (file: string) => anything || names.has(sameName(file));
    const changes = recording.changes.filter(({ repo, path }) =>
      isOurs(joinPath(repo, path)),
    );
    if (changes.length > 0) {
      entry.calls.push({ ...recording, changes });
    }
    entry.uncovered.push(
      ...uncovered.filter((file) => file.endsWith("/") || isOurs(file)),
    );
    entry.headMoves.push(...headMoves);
    return anything
      ? after.coversAll && skippedRepos.size === 0
      : [...byRepo.keys()].every((repo) => !skippedRepos.has(repo));
  }

  async function finishCall(
    entry: Turn,
    before: Snapshots | null,
    target: { files: string[]; anything: boolean },
    wasIncomplete: boolean,
  ): Promise<boolean> {
    let isComplete = false;
    try {
      isComplete = before !== null && (await recordCall(entry, before, target));
      entry.incomplete = wasIncomplete || !isComplete;
      if (before === null) {
        notice("snapshot-failed");
      }
    } catch {
      notice("snapshot-failed");
    }
    forgetIfEmpty(entry);
    await save().catch(() => {});
    return isComplete;
  }

  function noteUnrecorded(
    turnId: string,
    target: { files: string[]; anything: boolean },
  ) {
    unrecordedByTurn.set(turnId, [
      ...(unrecordedByTurn.get(turnId) ?? []),
      target,
    ]);
  }

  /** What there is on record for a Turn, counted. */
  function recordedOf(turnId: string) {
    const entry = journal.turns.find(({ id }) => id === turnId);
    return {
      calls: entry?.calls ?? [],
      uncovered: entry?.uncovered ?? [],
      unrecorded: unrecordedByTurn.get(turnId) ?? [],
    };
  }

  /** The files in it, without those that are back as they were. */
  function filesIn({
    calls,
    uncovered,
    unrecorded,
  }: ReturnType<typeof recordedOf>) {
    return {
      files: [
        ...new Set([
          ...changedFiles(calls),
          ...uncovered,
          ...unrecorded.flatMap(({ files }) => files),
        ]),
      ].sort(),
      mayHaveMissed: unrecorded.some(({ anything }) => anything),
    };
  }

  /** The Turn under way, started now if there is none. */
  function currentTurn(): Turn {
    turn ??= startTurn("", null);
    return turn;
  }

  /** Runs `run` between two snapshots, as part of a Turn. */
  function recordRun<T>(
    startedIn: Turn,
    target: { files: string[]; anything: boolean },
    run: () => Promise<T>,
    onRecorded: (changes: {
      recordings: readonly Recording[];
      isComplete: boolean;
    }) => void,
  ): Promise<T> {
    return enqueue(async () => {
      const entry = inJournal(startedIn);
      const wasIncomplete = entry.incomplete;
      const callsBefore = entry.calls.length;
      const before = await takeSnapshot(byRepository(target.files)).catch(
        () => null,
      );
      // In case the process ends before the tool does.
      entry.incomplete = true;
      await save().catch(() => {});
      try {
        return await run();
      } finally {
        const isComplete = await finishCall(
          entry,
          before,
          target,
          wasIncomplete,
        );
        onRecorded({ recordings: entry.calls.slice(callsBefore), isComplete });
      }
    });
  }

  function forgetIfEmpty(entry: Turn): void {
    const isEmpty =
      entry.calls.length === 0 &&
      entry.uncovered.length === 0 &&
      entry.headMoves.length === 0 &&
      !entry.incomplete;
    if (isEmpty) {
      journal.turns = journal.turns.filter(({ id }) => id !== entry.id);
    }
  }

  function startTurn(prompt: string, messageId: string | null): Turn {
    return {
      id: randomUUID(),
      messageId,
      prompt: turnName(prompt),
      unsent: null,
      startedAt: now(),
      calls: [],
      uncovered: [],
      incomplete: false,
      headMoves: [],
      undo: null,
    };
  }

  /** The files a Turn left different from how it found them. */
  function netChanges(calls: readonly Recording[]) {
    const byFile = new Map<string, { first: Change; last: Change }>();
    for (const change of calls.flatMap(({ changes }) => changes)) {
      const key = joinPath(change.repo, change.path);
      const first = byFile.get(key)?.first ?? change;
      byFile.set(key, { first, last: change });
    }
    return [...byFile].flatMap(([file, { first, last }]) =>
      isSameState(first.before, last.after) ? [] : [{ file, first, last }],
    );
  }

  function changedFiles(calls: readonly Recording[]): string[] {
    return netChanges(calls).map(({ file }) => file);
  }

  const isAtOnDisk: IsAt = (file, state) => isOnDisk(root, file, state);

  /**
   * How each file stands now, against how `changes` left it: those to put
   * back as they were before the first one, and those changed since.
   */
  async function inspect(changes: readonly Change[], isAt = isAtOnDisk) {
    const byFile = new Map<string, [Change, ...Change[]]>();
    for (const change of changes) {
      const key = joinPath(change.repo, change.path);
      const earlier = byFile.get(key);
      if (earlier === undefined) {
        byFile.set(key, [change]);
      } else {
        earlier.push(change);
      }
    }
    const files = await Promise.all(
      [...byFile].map(async ([file, [first, ...rest]]) => {
        const last = rest.at(-1) ?? first;
        // Changed by someone else between two of the agent's changes.
        const isMixed = rest.some(
          ({ before }, index) =>
            !isSameState(before, [first, ...rest][index]?.after ?? null),
        );
        const isBack = await isAt(file, first.before);
        const isAsLeft = !isMixed && (await isAt(file, last.after));
        return { file, first, last, isBack, isAsLeft };
      }),
    );
    return {
      toUndo: files.filter(({ isBack, isAsLeft }) => !isBack && isAsLeft),
      changed: files
        .filter(({ isBack, isAsLeft }) => !isBack && !isAsLeft)
        .map(({ file }) => file),
    };
  }

  type ToUndo = Awaited<ReturnType<typeof inspect>>["toUndo"];

  /** Throws unless everything needed to restore `files` is still there. */
  async function sizesOf(files: ToUndo): Promise<Map<string, number>> {
    const sizes = new Map<string, number>();
    for (const repo of new Set(files.map(({ first }) => first.repo))) {
      const oids = files.flatMap(({ first }) =>
        first.repo === repo && first.before !== null ? [first.before.oid] : [],
      );
      const found = await (await repoAt(repo)).sizesOf(oids);
      const missing = oids.filter((oid) => !found.has(oid)).length;
      if (missing > 0) {
        throw new Error(
          `${missing} of the recorded files are gone, so nothing was changed.`,
        );
      }
      for (const [oid, size] of found) {
        sizes.set(oid, size);
      }
    }
    return sizes;
  }

  /** Puts `files` back, reading many contents at a time but not all at once. */
  async function restoreAll(
    files: ToUndo,
    sizes: ReadonlyMap<string, number>,
    onDone: (file: string, fate: Fate) => void,
  ): Promise<void> {
    const batches: ToUndo[] = [];
    let batchBytes = 0;
    for (const file of files) {
      const size = sizes.get(file.first.before?.oid ?? "") ?? 0;
      const batch = batches.at(-1);
      if (
        batch === undefined ||
        batch[0]?.first.repo !== file.first.repo ||
        batchBytes + size > RESTORE_BATCH_BYTES
      ) {
        batches.push([file]);
        batchBytes = size;
      } else {
        batch.push(file);
        batchBytes += size;
      }
    }
    for (const batch of batches) {
      const repo = batch[0]?.first.repo ?? "";
      const contents = await (await repoAt(repo)).contentsOf(
        batch.flatMap(({ first }) =>
          first.before === null ? [] : [first.before.oid],
        ),
      );
      for (const { file, first, last } of batch) {
        const content =
          first.before === null ? undefined : contents.get(first.before.oid);
        const { before } = first;
        if (before === null || content === undefined) {
          continue;
        }
        // Checked again: the user may have saved it just now.
        onDone(
          file,
          (await isOnDisk(root, file, last.after))
            ? await attempt("restored", () =>
                restoreFile(root, file, before, content, last.after),
              )
            : "kept",
        );
      }
    }
  }

  /**
   * What putting back each group of changes in order would leave alone,
   * without changing anything. Later groups see the files as the earlier
   * ones would have left them.
   */
  async function plan(groups: readonly (readonly Change[])[]) {
    const planned = new Map<string, FileState>();
    const isAt: IsAt = (file, state) => {
      const known = planned.get(file);
      return known === undefined
        ? isOnDisk(root, file, state)
        : Promise.resolve(isSameState(known, state));
    };
    const changed = new Set<string>();
    const undoable = new Set<string>();
    for (const changes of groups) {
      const inspected = await inspect(changes, isAt);
      for (const file of inspected.changed) {
        changed.add(file);
      }
      for (const { file, first } of inspected.toUndo) {
        undoable.add(file);
        planned.set(file, first.before);
      }
    }
    return {
      changed: [...changed].sort(),
      undoable: [...undoable].filter((file) => !changed.has(file)).length,
    };
  }

  /**
   * What putting `changes` back would do. Throws, having changed nothing,
   * unless everything it needs is still recorded.
   */
  async function prepare(changes: readonly Change[]) {
    const { toUndo, changed } = await inspect(changes);
    return { toUndo, changed, sizes: await sizesOf(toUndo) };
  }

  /** Puts files back as prepared; those changed since are left alone. */
  async function apply({
    toUndo,
    changed,
    sizes,
  }: Awaited<ReturnType<typeof prepare>>): Promise<Map<string, Fate>> {
    const fates = new Map<string, Fate>(changed.map((file) => [file, "kept"]));
    // Deleting comes first: a folder may stand where a file was.
    for (const change of toUndo.filter(({ first }) => first.before === null)) {
      fates.set(
        change.file,
        (await isOnDisk(root, change.file, change.last.after))
          ? await attempt("deleted", () => removeFile(root, change.file))
          : "kept",
      );
    }
    await restoreAll(
      toUndo.filter(({ first }) => first.before !== null),
      sizes,
      (file, fate) => fates.set(file, fate),
    );
    return fates;
  }

  /** Undoes one Turn, recording what it changes so it can be redone. */
  async function undoTurn(target: Turn) {
    const prepared = await prepare(callChanges(target));

    // First, so that even an undo that is cut short can be reversed.
    const files = new Map<string, string[]>();
    for (const { first } of prepared.toUndo) {
      files.set(first.repo, [...(files.get(first.repo) ?? []), first.path]);
    }
    const before = await takeSnapshot(files);
    target.undo = {
      at: now(),
      finished: false,
      trees: [...before.byRepo].map(([repo, { tree }]) => ({
        repo,
        before: tree,
        after: tree,
      })),
      changes: [],
      fates: {},
    };
    await save();

    const fates = await apply(prepared);

    const after = await takeSnapshot(files);
    const recording =
      before.coversAll === after.coversAll
        ? (await compare(before, after)).recording
        : { trees: target.undo.trees, changes: [] };
    target.undo = {
      at: now(),
      finished: true,
      ...recording,
      fates: Object.fromEntries(fates),
    };
    // The model never heard of what an unsent one changed.
    if (target.unsent === null) {
      for (const [file, fate] of fates) {
        journal.untold[file] = fate;
      }
    }
    const putBack = [...fates.values()].some(
      (fate) => fate === "restored" || fate === "deleted",
    );
    if (
      target.unsent === null &&
      putBack &&
      !journal.untoldTurns.some(({ id }) => id === target.id)
    ) {
      const { id, prompt, startedAt } = target;
      journal.untoldTurns.push({ id, prompt, startedAt });
    }
    await save();

    const later = journal.turns.slice(journal.turns.indexOf(target));
    return {
      fates,
      incomplete: later.some(
        ({ incomplete, undo }) =>
          incomplete && (undo === null || undo === target.undo),
      ),
      commits: await commitsOf(target),
    };
  }

  /**
   * Undoes `targets`, given oldest first, newest first: one step that
   * `/redo` can take back.
   */
  async function undoTurns(
    targets: readonly [Turn, ...Turn[]],
    confirmed: boolean,
  ): Promise<UndoResult> {
    const [oldest] = targets;
    const newestFirst = [...targets].reverse();
    const { changed, undoable } = await plan(newestFirst.map(callChanges));
    if (changed.length > 0 && !confirmed) {
      return {
        outcome: "changed-since",
        prompt: oldest.prompt,
        turns: targets.length,
        changed,
        undoable,
      };
    }
    // First, so that `/redo` can take back even an undo cut short; it skips
    // the Turns that weren't undone.
    journal.redo.push(newestFirst.map(({ id }) => id));
    const fates = new Map<string, Fate>();
    let incomplete = false;
    const commits: string[] = [];
    for (const target of newestFirst) {
      const undone = await undoTurn(target);
      mergeFates(fates, undone.fates);
      incomplete ||= undone.incomplete;
      commits.push(...undone.commits.filter((line) => !commits.includes(line)));
    }
    return {
      outcome: "undone",
      prompt: oldest.prompt,
      turns: targets.length,
      ...byFate(fates),
      uncovered: [
        ...new Set(targets.flatMap(({ uncovered }) => uncovered)),
      ].sort(),
      incomplete,
      commits,
    };
  }

  /** Takes back the latest undo, oldest Turn first. */
  async function redoLatest(confirmed: boolean): Promise<RedoResult> {
    const undoneTurns = (journal.redo.at(-1) ?? []).flatMap((id) =>
      journal.turns.filter(
        (known) => known.id === id && known.undo?.finished === true,
      ),
    );
    const [oldest, ...newer] = undoneTurns.reverse();
    if (oldest === undefined) {
      if (journal.redo.length > 0) {
        journal.redo.pop();
        await save();
      }
      return { outcome: "nothing-to-redo" };
    }
    const targets = [oldest, ...newer];
    const { changed, undoable } = await plan(targets.map(undoChanges));
    if (changed.length > 0 && !confirmed) {
      return {
        outcome: "changed-since",
        prompt: oldest.prompt,
        turns: targets.length,
        changed,
        undoable,
      };
    }

    const fates = new Map<string, Fate>();
    const toldOf = new Set<string>();
    let incomplete = false;
    for (const target of targets) {
      const undoFates = Object.entries(target.undo?.fates ?? {});
      const changes = undoChanges(target);
      // Without its recording, what the undo put back stays.
      incomplete ||=
        changes.length === 0 &&
        undoFates.some(([, fate]) => fate === "restored" || fate === "deleted");
      mergeFates(fates, await apply(await prepare(changes)));
      for (const [file] of undoFates) {
        toldOf.add(file);
      }
      target.undo = null;
    }
    journal.redo.pop();
    journal.untoldTurns = journal.untoldTurns.filter(
      ({ id }) => !targets.some((target) => target.id === id),
    );

    // The model hears nothing of an undo that was taken back before it could.
    const stillUndone = new Set(
      journal.redo
        .flat()
        .flatMap((id) =>
          Object.keys(
            journal.turns.find((known) => known.id === id)?.undo?.fates ?? {},
          ),
        ),
    );
    journal.untold = Object.fromEntries(
      Object.entries(journal.untold).filter(([file]) => {
        const fate = fates.get(file);
        const isAsAgentLeft = fate !== "kept" && fate !== "failed";
        return !(toldOf.has(file) && !stillUndone.has(file) && isAsAgentLeft);
      }),
    );
    await save();
    return {
      outcome: "redone",
      prompt: oldest.prompt,
      turns: targets.length,
      ...byFate(fates),
      incomplete,
    };
  }

  async function commitsOf({ headMoves }: Turn): Promise<string[]> {
    const found = await Promise.all(
      [...new Set(headMoves.map(({ repo }) => repo))].map(async (repo) => {
        const moves = headMoves.filter((move) => move.repo === repo);
        const first = moves[0];
        const last = moves.at(-1);
        return first === undefined || last === undefined
          ? []
          : (await repoAt(repo))
              .commitsBetween(first.from, last.to)
              .catch(() => []);
      }),
    );
    return found.flat();
  }

  return {
    /**
     * Call it when the user sends a message: what follows is a new Turn.
     * `messageId` names that message, so the Turn can be found by it. What
     * was undone before can't be redone any more.
     */
    beginTurn(prompt: string, messageId: string | null = null): void {
      turn = startTurn(prompt, messageId);
      takenNote = null;
      if (!isEnabled) {
        notice("no-git");
        return;
      }
      // Ahead of the first tool, which would otherwise wait for it.
      enqueue(async () => {
        if (journal.redo.length > 0) {
          journal.redo = [];
          await save();
        }
        await cleanUpIfDue().catch(() => {});
        await takeSnapshot(new Map());
      }).catch(() => notice("snapshot-failed"));
    },

    /**
     * Says that the current Turn ended without its message being sent, so the
     * model never hears of it. A note that the message took goes with the next
     * one instead. `after` is the message before it.
     */
    markUnsent(after: string | null): void {
      const { id } = currentTurn();
      if (takenNote !== null) {
        journal.untold = { ...takenNote.untold, ...journal.untold };
        journal.untoldTurns.push(...takenNote.untoldTurns);
        takenNote = null;
      }
      enqueue(async () => {
        const known = journal.turns.find((each) => each.id === id);
        if (known !== undefined) {
          known.unsent = { after };
        }
        await save();
      }).catch(() => {});
    },

    /**
     * Runs a tool and records the files it changes. The tool runs, and its
     * result or error comes back, even when recording fails.
     */
    async record<T>(
      tool: string,
      input: unknown,
      run: () => Promise<T>,
    ): Promise<T> {
      const target = filesChangedBy(root, tool, input);
      if (target === null) {
        return run();
      }
      const startedIn = currentTurn();
      if (!isEnabled) {
        const result = await run();
        noteUnrecorded(startedIn.id, target);
        return result;
      }
      return recordRun(startedIn, target, run, ({ isComplete }) => {
        if (!isComplete) {
          noteUnrecorded(startedIn.id, target);
        }
      });
    },

    /**
     * Runs one of the project's checks and says which files it changed. They
     * count as the Turn's, so `/undo` puts them back too.
     */
    async recordCheck<T>(run: () => Promise<T>): Promise<{
      result: T;
      changed: string[];
      /** False when it may have changed files that nothing recorded. */
      isComplete: boolean;
    }> {
      if (!isEnabled) {
        return { result: await run(), changed: [], isComplete: false };
      }
      let changed: string[] = [];
      let isComplete = false;
      const result = await recordRun(
        currentTurn(),
        { files: [], anything: true },
        run,
        (recorded) => {
          changed = changedFiles(recorded.recordings);
          isComplete = recorded.isComplete;
        },
      );
      return { result, changed, isComplete };
    },

    /** What the current Turn changed, once its tools are done. */
    turnChanges(): Promise<TurnChanges> {
      const { id: turnId } = currentTurn();
      return enqueue(async () => {
        const recorded = recordedOf(turnId);
        const { calls, uncovered, unrecorded } = recorded;
        return {
          turnId,
          ...filesIn(recorded),
          version: calls.length + uncovered.length + unrecorded.length,
        };
      });
    },

    /**
     * How many changes to files are known in the current Turn, without waiting:
     * what a tool that still runs changes isn't in it yet. Leaves out commands
     * that nothing could record, so it can't say that nothing changed.
     */
    knownChanges(): { turnId: string; count: number } {
      const { id: turnId } = currentTurn();
      const { calls, uncovered, unrecorded } = recordedOf(turnId);
      const named = unrecorded.filter(({ files }) => files.length > 0);
      return {
        turnId,
        count: calls.length + uncovered.length + named.length,
      };
    },

    /**
     * Follows the current Turn from here on. The function it gives says which
     * files changed since, once the tools are done. Not by whom: the user may
     * have saved one while a tool ran.
     */
    watchChanges(): () => Promise<
      Pick<TurnChanges, "files" | "mayHaveMissed">
    > {
      const { id: turnId } = currentTurn();
      // What is still being recorded belongs to before.
      const start = enqueue(async () => recordedOf(turnId)).then(
        ({ calls, uncovered, unrecorded }) => ({
          calls: calls.length,
          uncovered: uncovered.length,
          unrecorded: unrecorded.length,
        }),
      );
      return async () => {
        const from = await start;
        return enqueue(async () => {
          const { calls, uncovered, unrecorded } = recordedOf(turnId);
          return filesIn({
            calls: calls.slice(from.calls),
            uncovered: uncovered.slice(from.uncovered),
            unrecorded: unrecorded.slice(from.unrecorded),
          });
        });
      };
    },

    /**
     * Undoes the latest Turn that changed files and wasn't undone yet, or,
     * given `messageIds`, every such Turn those messages started: "revert to
     * here". If some of the files changed since, it does nothing until called
     * with `confirmed`, and then leaves those alone.
     *
     * It restores files only. Commits, installs and migrations stay.
     */
    undo({
      confirmed = false,
      messageIds,
    }: {
      confirmed?: boolean;
      messageIds?: readonly string[];
    } = {}): Promise<UndoResult> {
      if (!isEnabled) {
        return Promise.resolve({ outcome: "no-git" });
      }
      return enqueue(async () => {
        const oldest = now() - limits.maxAgeMs;
        const undoable = journal.turns.filter(
          ({ calls, uncovered, undo, startedAt }) =>
            (calls.length > 0 || uncovered.length > 0) &&
            undo?.finished !== true &&
            startedAt >= oldest,
        );
        const [first, ...rest] =
          messageIds === undefined
            ? undoable.slice(-1)
            : undoable.filter(
                ({ messageId }) =>
                  messageId !== null && messageIds.includes(messageId),
              );
        return first === undefined
          ? { outcome: "nothing-to-undo" }
          : undoTurns([first, ...rest], confirmed);
      });
    },

    /**
     * Takes back the latest undo, until the next message. Files changed since
     * the undo are treated as in `undo`.
     */
    redo({
      confirmed = false,
    }: {
      confirmed?: boolean;
    } = {}): Promise<RedoResult> {
      if (!isEnabled) {
        return Promise.resolve({ outcome: "no-git" });
      }
      return enqueue(() => redoLatest(confirmed));
    },

    /** The Session's Turns that changed files, oldest first. */
    listTurns(): Promise<TurnSummary[]> {
      return enqueue(async () =>
        journal.turns.flatMap((known) => {
          const files = [
            ...new Set([...changedFiles(known.calls), ...known.uncovered]),
          ].sort();
          return files.length === 0
            ? []
            : [
                {
                  messageId: known.messageId,
                  prompt: known.prompt,
                  unsent: known.unsent,
                  startedAt: known.startedAt,
                  files,
                  undone: known.undo?.finished === true,
                },
              ];
        }),
      );
    },

    /**
     * What a Turn changed, file by file: the one `messageId` started, or the
     * latest that changed files and isn't undone. Null if there is none.
     */
    diff({ messageId }: { messageId?: string } = {}): Promise<TurnDiff | null> {
      return enqueue(async () => {
        const target =
          messageId === undefined
            ? journal.turns.findLast(
                ({ calls, undo }) =>
                  calls.length > 0 && undo?.finished !== true,
              )
            : journal.turns.find((known) => known.messageId === messageId);
        if (target === undefined) {
          return null;
        }
        const files = await Promise.all(
          netChanges(target.calls).map(async ({ file, first, last }) => ({
            path: file,
            status: diffStatus(first.before, last.after),
            patch: await (await repoAt(first.repo))
              .patch(file, first.before, last.after)
              .catch(() => null),
          })),
        );
        return {
          prompt: target.prompt,
          undone: target.undo?.finished === true,
          files: files.sort((a, b) => (a.path < b.path ? -1 : 1)),
          uncovered: [...new Set(target.uncovered)].sort(),
        };
      });
    },

    /** What was undone since the last message, for the next one; once. */
    takeNote(): UndoNote | null {
      const files = Object.entries(journal.untold).sort(([a], [b]) =>
        a < b ? -1 : 1,
      );
      const turns = journal.untoldTurns
        .toSorted((a, b) => a.startedAt - b.startedAt)
        .map(({ prompt }) => prompt);
      if (files.length === 0 && turns.length === 0) {
        return null;
      }
      takenNote = { untold: journal.untold, untoldTurns: journal.untoldTurns };
      journal.untold = {};
      journal.untoldTurns = [];
      enqueue(save).catch(() => {});
      const withFate = (fate: Fate) =>
        files.flatMap(([file, its]) => (its === fate ? [file] : []));
      return {
        turns: listTurns(turns),
        restored: listFiles(withFate("restored")),
        deleted: listFiles(withFate("deleted")),
        kept: listFiles([...withFate("kept"), ...withFate("failed")].sort()),
      };
    },

    /** Deletes what is too old, or over the disk limit. Runs by itself too. */
    cleanUp: () => enqueue(cleanUp),

    /** Synchronous, so it can run while the process exits. */
    close: closeRepos,
  };
}

/** Longest name of a Turn, the ellipsis included. */
const MAX_TURN_NAME = 80;

/**
 * Names a Turn by how its message starts: the first line, cut after the last
 * whole word that fits, with an ellipsis.
 */
function turnName(prompt: string): string {
  const [line = ""] = prompt.trim().split("\n");
  if (line.length <= MAX_TURN_NAME) {
    return line;
  }
  const fits = line.slice(0, MAX_TURN_NAME - 1);
  const space = fits.lastIndexOf(" ");
  return `${(space > 0 ? fits.slice(0, space) : fits).trimEnd()}…`;
}

/** What a Turn's tool calls changed, in order. */
function callChanges({ calls }: Turn): Change[] {
  return calls.flatMap(({ changes }) => changes);
}

/** What a Turn's undo changed; a redo puts these back. */
function undoChanges({ undo }: Turn): Change[] {
  return undo === null ? [] : undo.changes;
}

/** The later fate of a file wins, but one that failed stays failed. */
function mergeFates(into: Map<string, Fate>, from: ReadonlyMap<string, Fate>) {
  for (const [file, fate] of from) {
    into.set(file, into.get(file) === "failed" ? "failed" : fate);
  }
}

function byFate(fates: ReadonlyMap<string, Fate>): Fates {
  const withFate = (fate: Fate) =>
    [...fates].flatMap(([file, its]) => (its === fate ? [file] : [])).sort();
  return {
    restored: withFate("restored"),
    deleted: withFate("deleted"),
    kept: withFate("kept"),
    failed: withFate("failed"),
  };
}

function diffStatus(before: FileState, after: FileState): FileDiff["status"] {
  if (before === null) {
    return "added";
  }
  return after === null ? "deleted" : "modified";
}

/** One file that can't be undone must not stop the others. */
async function attempt(fate: Fate, work: () => Promise<void>): Promise<Fate> {
  try {
    await work();
    return fate;
  } catch {
    return "failed";
  }
}

function isSameState(a: FileChange["before"], b: FileChange["before"]) {
  return a === null || b === null
    ? a === b
    : a.oid === b.oid && a.mode === b.mode && a.permissions === b.permissions;
}

function joinPath(repo: string, file: string): string {
  return repo === "" ? file : `${repo}/${file}`;
}

function isWithin(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** Alike for names that some disks, as on macOS, take for the same file. */
function sameName(file: string): string {
  return file.normalize("NFC").toLowerCase();
}
