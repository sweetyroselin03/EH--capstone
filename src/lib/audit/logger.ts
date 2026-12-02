import { db, schema } from "../db";
import { coerceIdForType, getColumnDataType } from "../db/helpers";
import { desc } from "drizzle-orm";
import { computeAuditHash, GENESIS_HASH, AuditEntryData, AuditLogRow } from "./hasher";

const globalForAudit = globalThis as unknown as {
  __aehaMemoryAuditLog?: AuditLogRow[];
};

function getAuditBuffer(): AuditLogRow[] {
  if (!globalForAudit.__aehaMemoryAuditLog) {
    globalForAudit.__aehaMemoryAuditLog = [];
  }
  return globalForAudit.__aehaMemoryAuditLog;
}

export async function logAuditEvent(
  data: Omit<AuditEntryData, "ts"> & { ts?: string | Date }
): Promise<AuditLogRow> {
  const memoryAuditLog = getAuditBuffer();
  let tsDate = data.ts ? new Date(data.ts) : new Date();
  let prevHash = GENESIS_HASH;
  let lastTsMs = 0;

  let actorIdForRecord: string | null = data.actorId ? String(data.actorId) : null;

  if (process.env.DATABASE_URL && actorIdForRecord) {
    const actorColType = await getColumnDataType("audit_logs", "actor_id");
    const coerced = coerceIdForType(actorIdForRecord, actorColType);
    actorIdForRecord = coerced !== null ? String(coerced) : null;
  }

  try {
    if (process.env.DATABASE_URL) {
      const latest = await db
        .select()
        .from(schema.auditLogs)
        .orderBy(desc(schema.auditLogs.ts))
        .limit(1);

      if (latest && latest.length > 0 && latest[0].hash) {
        prevHash = latest[0].hash;
        lastTsMs = new Date(latest[0].ts).getTime();
      }
    } else if (memoryAuditLog.length > 0) {
      const last = memoryAuditLog[memoryAuditLog.length - 1];
      prevHash = last.hash;
      lastTsMs = new Date(last.ts).getTime();
    }
  } catch (err) {
    console.warn("Could not fetch previous audit hash; defaulting to genesis/memory:", err);
    if (memoryAuditLog.length > 0) {
      const last = memoryAuditLog[memoryAuditLog.length - 1];
      prevHash = last.hash;
      lastTsMs = new Date(last.ts).getTime();
    }
  }

  // Ensure strictly monotonic timestamp so chain order is always deterministic
  if (!data.ts && tsDate.getTime() <= lastTsMs) {
    tsDate = new Date(lastTsMs + 1);
  }

  const hash = computeAuditHash(
    {
      ts: tsDate,
      actorId: actorIdForRecord,
      actorType: data.actorType,
      action: data.action,
      entityType: data.entityType,
      entityId: String(data.entityId),
      details: data.details,
      ip: data.ip,
    },
    prevHash
  );

  const entry: AuditLogRow = {
    id: crypto.randomUUID(),
    ts: tsDate,
    actorId: actorIdForRecord,
    actorType: data.actorType,
    action: data.action,
    entityType: data.entityType,
    entityId: String(data.entityId),
    details: data.details || {},
    ip: data.ip || "127.0.0.1",
    prevHash,
    hash,
  };

  try {
    if (process.env.DATABASE_URL) {
      const inserted = await db
        .insert(schema.auditLogs)
        .values({
          ts: tsDate,
          actorId: actorIdForRecord as any,
          actorType: entry.actorType,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          details: entry.details,
          ip: entry.ip,
          prevHash: entry.prevHash,
          hash: entry.hash,
        })
        .returning({ id: schema.auditLogs.id });
      if (inserted[0]?.id !== undefined) {
        entry.id = String(inserted[0].id);
      }
    }
  } catch (err) {
    console.warn("Database insert for audit log failed; stored in memory fallback:", err);
  }

  memoryAuditLog.push(entry);
  return entry;
}

export async function getAuditLogs(): Promise<AuditLogRow[]> {
  const memoryAuditLog = getAuditBuffer();
  try {
    if (process.env.DATABASE_URL) {
      const rows = await db
        .select()
        .from(schema.auditLogs)
        .orderBy(schema.auditLogs.ts);
      if (rows.length > 0) {
        return rows.map((r) => ({
          ...r,
          id: String(r.id),
          actorId: r.actorId !== null && r.actorId !== undefined ? String(r.actorId) : null,
          actorType: r.actorType as "user" | "system" | "worker" | "ai",
          details: (r.details as Record<string, any>) || {},
        }));
      }
    }
  } catch (err) {
    console.warn("Could not query database audit logs; returning memory logs:", err);
  }

  return [...memoryAuditLog].sort(
    (a, b) => new Date(a.ts).getTime() - new Date(b.ts).getTime()
  );
}

export function getMemoryAuditLogs(): AuditLogRow[] {
  return getAuditBuffer();
}
