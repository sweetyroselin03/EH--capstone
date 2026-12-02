import os from "os";
import path from "path";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

type AppDb = NeonHttpDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __aehaNeonDb?: NeonHttpDatabase<typeof schema>;
  __aehaPglite?: PGlite;
  __aehaPgliteDb?: PgliteDatabase<typeof schema>;
  __aehaPgliteReadyPromise?: Promise<void>;
};

export function isUsingNeon(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getPgliteDataDir(): string {
  if (process.env.PGLITE_DATA_DIR && process.env.PGLITE_DATA_DIR.trim()) {
    return process.env.PGLITE_DATA_DIR.trim();
  }
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), ".aeha-pglite");
  }
  return path.join(process.cwd(), ".aeha-pglite");
}

function getOrCreateNeonDb(): NeonHttpDatabase<typeof schema> {
  if (!globalForDb.__aehaNeonDb) {
    const sql = neon(process.env.DATABASE_URL!.trim());
    globalForDb.__aehaNeonDb = drizzleNeon(sql, { schema });
  }
  return globalForDb.__aehaNeonDb;
}

export function getPgliteClient(): PGlite {
  if (!globalForDb.__aehaPglite) {
    globalForDb.__aehaPglite = new PGlite(getPgliteDataDir());
  }
  return globalForDb.__aehaPglite;
}

function getOrCreatePgliteDb(): PgliteDatabase<typeof schema> {
  if (!globalForDb.__aehaPgliteDb) {
    const client = getPgliteClient();
    globalForDb.__aehaPgliteDb = drizzlePglite(client, { schema });
  }
  return globalForDb.__aehaPgliteDb;
}

export function getDb(): AppDb {
  if (isUsingNeon()) {
    return getOrCreateNeonDb();
  }
  return getOrCreatePgliteDb() as unknown as AppDb;
}

/**
 * Ensures the embedded PGlite database has migrations applied before queries run.
 * No-op when DATABASE_URL (Neon) is configured.
 */
export async function ensureDbReady(): Promise<void> {
  if (isUsingNeon()) return;
  if (!globalForDb.__aehaPgliteReadyPromise) {
    globalForDb.__aehaPgliteReadyPromise = (async () => {
      const pgliteDb = getOrCreatePgliteDb();
      const migrationsFolder = path.join(process.cwd(), "src", "lib", "db", "migrations");
      await migratePglite(pgliteDb, { migrationsFolder });
    })();
  }
  await globalForDb.__aehaPgliteReadyPromise;
}

/**
 * Executes a parameterized SQL statement on either Neon or embedded PGlite.
 */
export async function executeRawSql<T = Record<string, any>>(
  sqlText: string,
  params: any[] = []
): Promise<T[]> {
  await ensureDbReady();
  if (isUsingNeon()) {
    const sql = neon(process.env.DATABASE_URL!.trim());
    const rows = await sql(sqlText, params);
    return rows as T[];
  }
  const client = getPgliteClient();
  const res = await client.query<T>(sqlText, params);
  return res.rows;
}

/**
 * Cleanly closes embedded PGlite instance (for CLI setup/seed scripts).
 */
export async function closeLocalDb(): Promise<void> {
  if (globalForDb.__aehaPglite) {
    await globalForDb.__aehaPglite.close();
    globalForDb.__aehaPglite = undefined;
    globalForDb.__aehaPgliteDb = undefined;
    globalForDb.__aehaPgliteReadyPromise = undefined;
  }
}

// Lazy proxy so importing `db` during `next build` does not open PGlite file locks eagerly
export const db: AppDb = new Proxy({} as AppDb, {
  get(_target, prop) {
    const instance = getDb() as any;
    const value = instance[prop];
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export { schema };
