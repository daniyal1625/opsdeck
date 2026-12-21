import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  __opsdeckPool?: Pool;
};

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  return new Pool({
    ...(connectionString ? { connectionString } : {}),
    max: 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: process.env.NODE_ENV === "test",
  });
}

export const pool = globalForDb.__opsdeckPool ?? createPool();
if (process.env.NODE_ENV !== "production") {
  globalForDb.__opsdeckPool = pool;
}

export const db = drizzle(pool, { schema });
export type Database = typeof db;
