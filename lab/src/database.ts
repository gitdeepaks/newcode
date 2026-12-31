import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { SQL } from "bun";

const MIGRATIONS = resolve(
  import.meta.dirname,
  "../../packages/db/prisma/migrations",
);
const IMAGE = "postgres:17-alpine";

export type Database = {
  /** A database of its own for one scenario, with all migrations applied. */
  create: (name: string) => Promise<string>;
  stop: () => Promise<void>;
};

/**
 * A real Postgres in Docker, thrown away after the run. The in-memory one of
 * the tests answers one request at a time and mixes up parallel ones, which
 * newcode sends all the time. Null without Docker, and without a server of the
 * lab's own in `LAB_POSTGRES`, such as in a container that has no Docker.
 */
export async function startDatabase(): Promise<Database | null> {
  const given = process.env.LAB_POSTGRES;
  return given === undefined ? startContainer() : useServer(given);
}

async function startContainer(): Promise<Database | null> {
  const name = `newcode-lab-${process.pid}`;
  const started = await docker(
    ...["run", "--detach", "--rm", "--name", name],
    // Only for this computer, and in memory.
    ...["--publish", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql/data"],
    ...["--env", "POSTGRES_HOST_AUTH_METHOD=trust", IMAGE],
    ...["-c", "fsync=off", "-c", "max_connections=300"],
  );
  if (started === null) {
    return null;
  }
  const address = await docker("port", name, "5432/tcp");
  return useServer(`postgresql://postgres@${address?.trim()}`, async () => {
    await docker("kill", name);
  });
}

/** `server` is its address, without a database. */
async function useServer(
  server: string,
  stop?: () => Promise<void>,
): Promise<Database> {
  const url = (database: string) => `${server}/${database}`;
  await untilReady(url("postgres"));

  const admin = new SQL(url("postgres"), { max: 1 });
  await admin`CREATE DATABASE lab_template`;
  const template = new SQL(url("lab_template"), { max: 1 });
  for (const migration of await migrations()) {
    await template.unsafe(migration).simple();
  }
  await template.close();
  return {
    async create(database) {
      await admin.unsafe(`CREATE DATABASE "${database}" TEMPLATE lab_template`);
      return url(database);
    },
    async stop() {
      await admin.close();
      await stop?.();
    },
  };
}

async function migrations(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS, { withFileTypes: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .map((name) => readFile(join(MIGRATIONS, name, "migration.sql"), "utf8")),
  );
}

/** What it printed; null if there is no Docker, or it says no. */
async function docker(...args: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(["docker", ...args], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const stdout = await new Response(proc.stdout).text();
    return (await proc.exited) === 0 ? stdout : null;
  } catch {
    return null;
  }
}

/** It starts twice: first to set itself up, without listening to others. */
async function untilReady(url: string): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const sql = new SQL(url, { max: 1, connectionTimeout: 2 });
    try {
      await sql`SELECT 1`;
      return;
    } catch {
      await Bun.sleep(200);
    } finally {
      await sql.close();
    }
  }
  throw new Error("The lab's Postgres didn't start");
}
