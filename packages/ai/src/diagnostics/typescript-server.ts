import { type ChildProcess, spawn } from "node:child_process";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createMessageConnection,
  type MessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-jsonrpc/node";
import { z } from "zod";
import { shellEnv } from "../permissions/shell-env";
import { holdGroup } from "../processes/process-group";
import type { Sandbox } from "../sandbox/sandbox";
import { hasSecretMark } from "../sandbox/secret-files";
import {
  type DiagnosticsProvider,
  type DiagnosticsTarget,
  type FoundError,
  STOPPED,
} from "./provider";
import { installedTypescript } from "./tsconfig";

const PROGRAM = "typescript-language-server";
/** Files checked for a whole project; each is a request of its own. */
const MAX_FILES = 2_000;

const projectInfoSchema = z.object({
  body: z.object({ fileNames: z.array(z.string()) }),
});
const diagnosticsSchema = z.object({
  body: z.array(
    z.object({
      start: z.object({ line: z.number(), offset: z.number() }),
      text: z.string(),
      code: z.number().optional(),
      category: z.string(),
    }),
  ),
});

type Server = {
  connection: MessageConnection;
  /** What the server was last told of each file it has open. */
  open: Map<string, { version: number; text: string }>;
  close(): void;
};

/**
 * The TypeScript language server, where the project or the user has installed
 * one. It checks with the project's own TypeScript, but it loads that code,
 * and the plugins `tsconfig.json` names, so it starts only in the sandbox, and only if the user
 * lets the project's code run.
 */
export function typescriptServerProvider({
  workspaceRoot,
  sandbox,
  mayRunProjectCode,
}: {
  workspaceRoot: string;
  sandbox: Sandbox;
  /** Whether the user lets this project's own code run, as for Checks. */
  mayRunProjectCode: () => boolean;
}): DiagnosticsProvider {
  /** By the TypeScript they use; started at the first check. */
  const servers = new Map<string, Promise<Server | null>>();

  async function serverFor(
    tsconfig: string,
  ): Promise<{ server: Server } | { reason: string }> {
    if (!mayRunProjectCode()) {
      return {
        reason: `${PROGRAM} runs the project's code, which the user hasn't allowed with /checks`,
      };
    }
    if (!sandbox.isOn) {
      return {
        reason: `${PROGRAM} runs the project's code, so it needs newcode's sandbox`,
      };
    }
    const typescript = installedTypescript(tsconfig);
    const program = findProgram(path.dirname(tsconfig));
    if (typescript === null || program === null) {
      return {
        reason: `${typescript === null ? "typescript" : PROGRAM} isn't installed in the project`,
      };
    }
    const known = servers.get(typescript.dir);
    const starting =
      known ??
      startServer({
        program,
        typescript: typescript.dir,
        workspaceRoot,
        sandbox,
        onEnd: () => servers.delete(typescript.dir),
      }).catch(() => null);
    servers.set(typescript.dir, starting);
    const server = await starting;
    return server === null
      ? { reason: `${PROGRAM} doesn't start` }
      : { server };
  }

  async function findErrors({
    tsconfig,
    files,
  }: DiagnosticsTarget): Promise<
    { ok: true; errors: FoundError[] } | { ok: false; reason: string }
  > {
    const found = await serverFor(tsconfig);
    if ("reason" in found) {
      return { ok: false, reason: found.reason };
    }
    const { server } = found;
    const wanted =
      files ?? [await anyFileOf(tsconfig)].filter((f) => f !== null);
    const [first] = wanted;
    if (first === undefined) {
      return { ok: false, reason: "the project has no TypeScript files" };
    }
    await syncFiles(server, wanted);
    const all =
      files ?? (await projectFiles(server, { file: first, tsconfig }));
    const errors: FoundError[] = [];
    for (const file of all) {
      for (const kind of [
        "syntacticDiagnosticsSync",
        "semanticDiagnosticsSync",
      ]) {
        const { body } = diagnosticsSchema.parse(
          await request(server, kind, { file }),
        );
        errors.push(
          ...body
            .filter(({ category }) => category === "error")
            .map(({ start, text, code }) => ({
              file,
              line: start.line,
              column: start.offset,
              code: code === undefined ? "" : `TS${code}`,
              message: text,
            })),
        );
      }
    }
    return { ok: true, errors };
  }

  return {
    name: PROGRAM,
    async check(target, signal) {
      if (signal.aborted) {
        return STOPPED;
      }
      const stopped = Promise.withResolvers<typeof STOPPED>();
      const onAbort = () => stopped.resolve(STOPPED);
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        // The server goes on when a check is stopped: the next finds it ready.
        return await Promise.race([
          stopped.promise,
          findErrors(target).catch((error: unknown) => ({
            ok: false as const,
            reason: `${PROGRAM} failed: ${error instanceof Error ? error.message : String(error)}`,
          })),
        ]);
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    },
    close() {
      for (const starting of servers.values()) {
        void starting.then((server) => server?.close());
      }
      servers.clear();
    },
  };
}

async function startServer({
  program,
  typescript,
  workspaceRoot,
  sandbox,
  onEnd,
}: {
  program: string;
  typescript: string;
  workspaceRoot: string;
  sandbox: Extract<Sandbox, { isOn: true }>;
  onEnd: () => void;
}): Promise<Server> {
  const run = await sandbox.wrap([program, "--stdio"], shellEnv([]), {
    keepsRunning: true,
  });
  const [command = program, ...args] = run.argv;
  const proc = spawn(command, args, {
    cwd: workspaceRoot,
    env: run.env,
    stdio: ["pipe", "pipe", "ignore"],
    detached: true,
  });
  const connection = createMessageConnection(
    new StreamMessageReader(proc.stdout),
    new StreamMessageWriter(proc.stdin),
  );
  const group = proc.pid === undefined ? null : holdGroup(proc.pid);
  const ended = whenEnded(proc);
  function close() {
    connection.dispose();
    group?.kill();
  }
  void ended.then(() => {
    onEnd();
    close();
  });
  connection.listen();
  const initialized = connection.sendRequest("initialize", {
    processId: process.pid,
    rootUri: pathToFileURL(workspaceRoot).href,
    capabilities: {},
    initializationOptions: {
      // It would install packages from npm by itself.
      disableAutomaticTypingAcquisition: true,
      tsserver: { path: path.join(typescript, "lib") },
    },
  });
  initialized.catch(() => {});
  const isUp = await Promise.race([
    initialized.then(() => true),
    ended.then(() => false),
  ]);
  if (!isUp) {
    throw new Error(`${PROGRAM} ended as it started`);
  }
  await connection.sendNotification("initialized", {});
  return { connection, open: new Map(), close };
}

function whenEnded(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    proc.once("error", () => resolve());
    proc.once("exit", () => resolve());
  });
}

/**
 * Tells the server what is on disk now, for `files` and for every file it has
 * open: it doesn't look at the disk for those.
 */
async function syncFiles(
  { connection, open }: Server,
  files: readonly string[],
) {
  for (const file of new Set([...open.keys(), ...files])) {
    const textDocument = { uri: pathToFileURL(file).href };
    const known = open.get(file);
    const text = readText(file);
    if (text === null) {
      if (open.delete(file)) {
        await connection.sendNotification("textDocument/didClose", {
          textDocument,
        });
      }
    } else if (known === undefined) {
      open.set(file, { version: 1, text });
      await connection.sendNotification("textDocument/didOpen", {
        textDocument: {
          ...textDocument,
          languageId: languageOf(file),
          version: 1,
          text,
        },
      });
    } else if (known.text !== text) {
      const version = known.version + 1;
      open.set(file, { version, text });
      await connection.sendNotification("textDocument/didChange", {
        textDocument: { ...textDocument, version },
        contentChanges: [{ text }],
      });
    }
  }
}

/** Asks TypeScript itself: its answer is for the file as it is now. */
function request(
  { connection }: Server,
  command: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return connection.sendRequest("workspace/executeCommand", {
    command: "typescript.tsserverRequest",
    arguments: [command, args],
  });
}

async function projectFiles(
  server: Server,
  { file, tsconfig }: { file: string; tsconfig: string },
): Promise<string[]> {
  const { body } = projectInfoSchema.parse(
    await request(server, "projectInfo", {
      file,
      projectFileName: tsconfig,
      needFileNameList: true,
    }),
  );
  return body.fileNames
    .filter(
      (name) => !name.includes("/node_modules/") && !name.endsWith(".json"),
    )
    .slice(0, MAX_FILES);
}

async function anyFileOf(tsconfig: string): Promise<string | null> {
  const files = new Bun.Glob("**/*.{ts,tsx,mts,cts}").scan({
    cwd: path.dirname(tsconfig),
    absolute: true,
  });
  for await (const file of files) {
    if (!file.includes("/node_modules/") && !file.endsWith(".d.ts")) {
      return file;
    }
  }
  return null;
}

/** In the project's packages, else on the PATH. */
function findProgram(folder: string): string | null {
  for (let dir = folder; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const program = path.join(dir, "node_modules", ".bin", PROGRAM);
    if (existsSync(program)) {
      return program;
    }
  }
  return Bun.which(PROGRAM);
}

function languageOf(file: string): string {
  const isJsx = file.endsWith("x");
  const isTypescript = /\.[cm]?tsx?$/.test(file);
  return `${isTypescript ? "typescript" : "javascript"}${isJsx ? "react" : ""}`;
}

/** Null for a secret too: the server's errors would quote it. */
function readText(file: string): string | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = fstatSync(fd);
    return info.isFile() && !hasSecretMark(info)
      ? readFileSync(fd, "utf8")
      : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
