import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Subprocess } from "bun";
import { z } from "zod";
import type { Database } from "./database";
import { installCli, type Release } from "./package";
import {
  type Control,
  type Fault,
  type LabState,
  type Scripts,
  stateSchema,
} from "./script";
import { type SignIn, startSignIn } from "./sign-in";
import { LabError, Terminal } from "./terminal";

export type Run = {
  release: Release;
  /** Null: each server has an in-memory one. */
  database: Database | null;
  certificate: { key: string; cert: string };
};

const REPO = resolve(import.meta.dirname, "../..");

/** What the home screen's prompt says once newcode is ready. */
const READY = "Press Enter to open chat";

/**
 * All that one scenario needs, and nothing that another one or the user has:
 * a home folder with newcode in it, a project, a server and a sign-in page.
 */
export class Lab {
  private readonly terminals: Terminal[] = [];
  private opened = 0;
  private server: { process: Subprocess; url: string } | null = null;

  private constructor(
    private readonly name: string,
    readonly dir: string,
    private readonly run: Run,
    readonly signIn: SignIn,
    private readonly serverPort: number,
    readonly callbackPort: number,
    /** The installed `newcode`. */
    readonly program: string,
    private readonly databaseUrl: string | null,
  ) {}

  get home() {
    return join(this.dir, "home");
  }

  get project() {
    return join(this.dir, "project");
  }

  static async create(name: string, dir: string, run: Run): Promise<Lab> {
    const home = join(dir, "home");
    for (const folder of [home, join(dir, "project"), join(dir, "tmp")]) {
      await mkdir(folder, { recursive: true });
    }
    const signIn = startSignIn(run.certificate, freePort());
    const ports = {
      server: freePort(),
      signIn: signIn.port,
      callback: freePort(),
    };
    const program = await installCli(run.release.app, home, ports);
    const lab = new Lab(
      name,
      dir,
      run,
      signIn,
      ports.server,
      ports.callback,
      program,
      (await run.database?.create(name)) ?? null,
    );
    await lab.write(
      "home/.gitconfig",
      "[user]\n  name = Tester\n  email = tester@example.invalid\n[init]\n  defaultBranch = main\n",
    );
    await lab.write("home/.config/newcode/config.json", {
      modelId: "claude-haiku-5-5",
    });
    await lab.setLogin({ accessToken: "oat_1.0" });
    await lab.setBrowser("follows");
    await lab.startServer();
    return lab;
  }

  /** A file of the scenario's folder: an object is written as JSON. */
  async write(file: string, content: string | object): Promise<void> {
    const at = join(this.dir, file);
    await mkdir(dirname(at), { recursive: true });
    await writeFile(
      at,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }

  read(file: string): Promise<string> {
    return readFile(join(this.dir, file), "utf8");
  }

  exists(file: string): Promise<boolean> {
    return Bun.file(join(this.dir, file)).exists();
  }

  /** Null signs out. */
  async setLogin(login: Record<string, unknown> | null): Promise<void> {
    const file = join(this.home, ".config/newcode/auth.json");
    if (login === null) {
      await Bun.file(file).delete();
      return;
    }
    await this.write("home/.config/newcode/auth.json", login);
    await chmod(file, 0o600);
  }

  /** What stands in for the browser: it follows the link, or isn't there. */
  async setBrowser(kind: "follows" | "missing"): Promise<void> {
    const opens = `for a in "$@"; do case "$a" in http*) /usr/bin/curl -skL "$a" >/dev/null 2>&1 & ;; esac; done`;
    for (const name of ["open", "xdg-open"]) {
      await this.write(
        `bin/${name}`,
        `#!/bin/bash\n${kind === "follows" ? opens : "exit 1"}\n`,
      );
      await chmod(join(this.dir, "bin", name), 0o755);
    }
  }

  /**
   * Runs the real `install.sh`, which downloads the lab's own release. It says
   * all that it printed, and how it ended.
   */
  async install(
    env: Record<string, string> = {},
  ): Promise<{ said: string; exitCode: number }> {
    await this.write(
      "bin/curl",
      `#!/bin/bash
while [ $# -gt 0 ]; do
  case "$1" in -o) to="$2"; shift ;; http*) from="$1" ;; esac
  shift
done
exec cp "$LAB_RELEASE/$(basename "$from")" "$to"
`,
    );
    await chmod(join(this.dir, "bin/curl"), 0o755);
    const proc = Bun.spawn(["sh", join(REPO, "scripts/install.sh")], {
      cwd: this.project,
      env: { ...this.env, LAB_RELEASE: this.run.release.files, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { said: `${stdout}${stderr}`, exitCode };
  }

  /** The archive of the release, and its checksum. */
  get releaseFiles() {
    return this.run.release.files;
  }

  /** What every program of the scenario gets, and no more. */
  get env(): Record<string, string> {
    const bun = dirname(process.execPath);
    return {
      PATH: [
        join(this.dir, "bin"),
        bun,
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
        "/usr/sbin",
        "/sbin",
      ].join(":"),
      HOME: this.home,
      TMPDIR: join(this.dir, "tmp"),
      USER: "tester",
      SHELL: "/bin/bash",
      LANG: "en_US.UTF-8",
      TERM: "tmux-256color",
      COLORTERM: "truecolor",
      NODE_EXTRA_CA_CERTS: this.run.certificate.cert,
    };
  }

  /** Runs a script in the project, as the user would beside newcode. */
  async sh(script: string): Promise<string> {
    const proc = Bun.spawn(["bash", "-c", script], {
      cwd: this.project,
      env: this.env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      throw new LabError(`\`${script}\` ended with ${exitCode}: ${stderr}`);
    }
    return stdout;
  }

  /** Opens newcode in the project, and waits for the home screen. */
  async newcode({
    args = [],
    cwd = this.project,
    env = {},
    ready = READY,
    ...size
  }: {
    args?: string[];
    cwd?: string;
    env?: Record<string, string>;
    /** Null doesn't wait. */
    ready?: string | null;
    width?: number;
    height?: number;
  } = {}): Promise<Terminal> {
    this.opened += 1;
    const terminal = await Terminal.open({
      name: `${this.name}-${this.opened}`,
      command: [this.program, ...args],
      cwd,
      env: { ...this.env, ...env },
      ...size,
    });
    this.terminals.push(terminal);
    if (ready !== null) {
      await terminal.waitFor(ready, 20);
    }
    return terminal;
  }

  /** On the port that newcode knows, also after `stopServer`. */
  async startServer(): Promise<void> {
    const process_ = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        join(import.meta.dirname, "server.ts"),
      ],
      {
        env: {
          ...this.env,
          LAB_PORT: String(this.serverPort),
          ...(this.databaseUrl === null
            ? {}
            : { DATABASE_URL: this.databaseUrl }),
        },
        stdout: "pipe",
        stderr: Bun.file(join(this.dir, "server.log")),
      },
    );
    const reader = process_.stdout.getReader();
    const { value } = await reader.read();
    void reader.cancel();
    if (value === undefined) {
      throw new LabError(
        `The lab's server didn't start: ${await this.read("server.log")}`,
      );
    }
    this.server = {
      process: process_,
      url: `http://127.0.0.1:${this.serverPort}`,
    };
  }

  /** An in-memory database goes with it. */
  async stopServer(): Promise<void> {
    this.server?.process.kill("SIGKILL");
    await this.server?.process.exited;
    this.server = null;
  }

  private async ask(path: string, body?: string): Promise<string> {
    if (this.server === null) {
      throw new LabError("The lab's server is stopped");
    }
    const response = await fetch(
      `${this.server.url}/__lab/${path}`,
      body === undefined ? {} : { method: "POST", body },
    );
    const text = await response.text();
    if (!response.ok) {
      throw new LabError(`The lab's server says ${response.status}: ${text}`);
    }
    return text;
  }

  async control(control: Control): Promise<void> {
    await this.ask("control", JSON.stringify(control));
  }

  /** What the model does for a message with `[[name]]` in it. */
  model(scripts: Scripts): Promise<void> {
    return this.control({ scripts });
  }

  fail(...faults: Fault[]): Promise<void> {
    return this.control({ faults });
  }

  async state(): Promise<LabState> {
    return stateSchema.parse(JSON.parse(await this.ask("state")));
  }

  async sql(query: string): Promise<Record<string, unknown>[]> {
    return z
      .array(z.record(z.string(), z.unknown()))
      .parse(JSON.parse(await this.ask("sql", query)));
  }

  /** The user messages that reached the model, each once, in order. */
  async sentToModel(): Promise<string> {
    const { modelCalls } = await this.state();
    return modelCalls
      .filter(({ kind }) => kind === "chat")
      .map(({ messages }) => messages)
      .join("\n");
  }

  /**
   * What the tools of the last turn gave the model, in order: each is JSON, or
   * the text of an error.
   */
  async toolResults(): Promise<string[]> {
    const { modelCalls } = await this.state();
    const last = modelCalls.findLast(({ kind }) => kind === "chat");
    return last === undefined ? [] : toolResultsIn(last.messages);
  }

  /** What the terminals show now, for the report of a failure. */
  async screens(): Promise<string> {
    const screens = await Promise.all(
      this.terminals.map((terminal) => terminal.screen().catch(() => "")),
    );
    return screens.join("\n--- next window ---\n");
  }

  async close(): Promise<void> {
    await Promise.all(this.terminals.map((terminal) => terminal.close()));
    await this.stopServer();
    this.signIn.stop();
  }
}

const resultPartSchema = z.object({
  type: z.literal("tool_result"),
  content: z.union([z.string(), z.array(z.object({ text: z.string() }))]),
});

/** From a conversation in Anthropic's form. */
function toolResultsIn(messages: string): string[] {
  const conversation = z
    .array(z.object({ content: z.unknown() }))
    .parse(JSON.parse(messages));
  return conversation.flatMap(({ content }) =>
    (Array.isArray(content) ? content : []).flatMap((part) => {
      const result = resultPartSchema.safeParse(part);
      if (!result.success) {
        return [];
      }
      const said = result.data.content;
      return [
        typeof said === "string"
          ? said
          : said.map(({ text }) => text).join("\n"),
      ];
    }),
  );
}

/** Given out in this run. Each counts once, also between scenarios. */
const givenPorts = new Set<number>();

/**
 * One that nothing listens on right now, and that no other part of the lab was
 * given: `localhost` can be two addresses, and a port free on just one.
 */
function freePort(): number {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const { port } = server;
  server.stop(true);
  if (port === undefined) {
    throw new Error("no free port");
  }
  if (givenPorts.has(port)) {
    return freePort();
  }
  givenPorts.add(port);
  return port;
}
