import { neon } from "@neondatabase/serverless";
import { db, schema } from "./index";
import { eq } from "drizzle-orm";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_RE = /^\d+$/;

const globalForDbMeta = globalThis as unknown as {
  __aehaColumnTypes?: Map<string, string>;
};

function getColumnCache(): Map<string, string> {
  if (!globalForDbMeta.__aehaColumnTypes) {
    globalForDbMeta.__aehaColumnTypes = new Map<string, string>();
  }
  return globalForDbMeta.__aehaColumnTypes;
}

export function getRawSql() {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  return neon(url);
}

/**
 * Inspects and caches the PostgreSQL data_type for a public table column
 * (e.g. "uuid", "integer", "bigint", "text").
 */
export async function getColumnDataType(
  tableName: string,
  columnName: string
): Promise<string> {
  const cache = getColumnCache();
  const key = `${tableName}.${columnName}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const sql = getRawSql();
  if (!sql) return "unknown";

  try {
    const rows = (await sql(
      `SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2 LIMIT 1`,
      [tableName, columnName]
    )) as Array<{ data_type: string }>;

    const dataType = rows[0]?.data_type?.toLowerCase() || "unknown";
    cache.set(key, dataType);
    return dataType;
  } catch {
    return "unknown";
  }
}

/**
 * Coerces an ID value so it never triggers an "invalid input syntax for type integer/uuid"
 * error when the live DB column type differs (e.g. legacy integer IDs vs uuid IDs).
 */
export function coerceIdForType(
  value: string | number | null | undefined,
  dataType: string
): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  const str = String(value).trim();
  if (!str) return null;

  if (dataType === "integer" || dataType === "bigint" || dataType === "smallint") {
    return INT_RE.test(str) ? Number(str) : null;
  }
  if (dataType === "uuid") {
    return UUID_RE.test(str) ? str : null;
  }
  return str;
}

/**
 * Resolves the authenticated user's database ID safely by email (never querying
 * users.id with a synthetic fallback UUID like 00000000-...-0001).
 */
export async function resolveDbUserIdByEmail(
  email: string | null | undefined
): Promise<string | number | null> {
  if (!process.env.DATABASE_URL || !email) return null;
  try {
    const rows = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email.toLowerCase().trim()))
      .limit(1);
    return rows[0]?.id ?? null;
  } catch {
    return null;
  }
}
