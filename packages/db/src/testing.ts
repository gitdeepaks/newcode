import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const MIGRATIONS_DIR = path.resolve(
  import.meta.dirname,
  "../prisma/migrations",
);

let started: Promise<void> | undefined;

/**
 * Points `DATABASE_URL` at an in-memory Postgres with every migration
 * applied, shared by all tests in the process.
 *
 * Await it before importing anything that loads `@newcode/db`, which reads
 * the URL on import: use `await import(...)`, never a static import. One
 * that skips this fails with "DATABASE_URL is not set", because
 * `scripts/test-preload.ts` removes the real URL that Bun reads from `.env`.
 */
export function startTestDatabase(): Promise<void> {
  started ??= start();
  return started;
}

async function start(): Promise<void> {
  // Its initdb "exits" with 99 and leaves that as this process's exit code,
  // which would fail a test run whose tests all pass.
  const { exitCode } = process;
  const db = await PGlite.create();
  process.exitCode = exitCode ?? 0;
  for (const entry of readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((candidate) => candidate.isDirectory())
    .map((directory) => directory.name)
    .sort()) {
    await db.exec(
      readFileSync(path.join(MIGRATIONS_DIR, entry, "migration.sql"), "utf8"),
    );
  }
  const server = new PGLiteSocketServer({
    db,
    host: "127.0.0.1",
    port: 0,
    maxConnections: 20,
  });
  await server.start();
  process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres`;
}
