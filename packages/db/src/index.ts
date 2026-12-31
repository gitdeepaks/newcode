import { PrismaPg } from "@prisma/adapter-pg";
import { type Prisma, PrismaClient } from "../generated/client";
import { storableJson } from "./plain-json";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set");
}

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });

export const prisma = new PrismaClient({ adapter });
export * from "../generated/client";
export { withStorableText } from "./plain-json";

// Coerce a typed object into a value Prisma's `Json` columns accept. TS
// shapes can carry `| undefined` on optional fields; `Prisma.InputJsonValue`
// rejects undefined. JSON.stringify strips it, and the parsed result is
// structurally JSON — so call sites never need an `as` cast. Text that
// Postgres can't store is replaced on the way.
export function toJsonPayload(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(storableJson(value));
}
