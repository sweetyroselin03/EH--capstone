import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import {
  coerceIdForType,
  getColumnDataType,
  getRawSql,
  resolveDbUserIdByEmail,
} from "@/lib/db/helpers";
import { getMemoryStore } from "@/lib/db/memory-store";
import { logAuditEvent } from "@/lib/audit/logger";
import { assertInScope, normalizeScopeTargetInput, ScopeViolationError } from "@/lib/scope/guard";
import { ASSESSMENT_MODES, TARGET_TYPES } from "@/lib/scope/constants";
import { auth } from "@/lib/auth";
import { desc } from "drizzle-orm";

const CreateAssessmentSchema = z.object({
  name: z.string().trim().min(3, "Assessment name must be at least 3 characters.").max(100),
  mode: z.enum(ASSESSMENT_MODES).default("demo"),
  rulesOfEngagement: z.string().trim().min(10, "Rules of Engagement must be at least 10 characters."),
  authorizationConfirmed: z.literal(true, {
    errorMap: () => ({ message: "You must confirm you are authorized to test these targets." }),
  }),
  authorizationNote: z.string().trim().min(5, "Written authorization reference note is required (min 5 characters)."),
  targets: z
    .array(
      z.object({
        type: z.enum(TARGET_TYPES),
        value: z.string().min(1, "Target value is required."),
        criticality: z.number().int().min(1).max(5).default(3),
        excluded: z.boolean().default(false),
        allowSubdomains: z.boolean().optional(),
      })
    )
    .min(1, "At least one target must be added."),
});

function formatZodError(error: z.ZodError): string {
  const first = error.errors[0];
  if (!first) return "Invalid assessment payload.";
  const path = first.path.join(".");
  return path ? `${path}: ${first.message}` : first.message;
}

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    if (process.env.DATABASE_URL) {
      const allAssessments = await db
        .select()
        .from(schema.assessments)
        .orderBy(desc(schema.assessments.createdAt));
      return NextResponse.json({ success: true, data: allAssessments });
    }

    const store = getMemoryStore();
    const sorted = [...store.assessments].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return NextResponse.json({
      success: true,
      data: sorted,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "127.0.0.1";
  let actorId: string | null = null;
  let actorEmail: string | null = null;
  let requestedMode: string = "demo";

  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any).role;
    actorId = (session.user as any).id ? String((session.user as any).id) : null;
    actorEmail = session.user.email || null;
    if (role === "VIEWER") {
      return NextResponse.json(
        { success: false, error: "Forbidden: VIEWER accounts cannot launch assessments." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = CreateAssessmentSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: formatZodError(parsed.error) },
        { status: 400 }
      );
    }

    const { name, mode, rulesOfEngagement, authorizationConfirmed, authorizationNote, targets } =
      parsed.data;
    requestedMode = mode;

    // Normalize every target input (trim, lowercase hostnames, strip trailing dot, validate IP/CIDR via ipaddr.js)
    const normalizedTargets = targets.map((t) => {
      const norm = normalizeScopeTargetInput(t.type, t.value);
      return {
        type: norm.type,
        value: norm.value,
        criticality: t.criticality,
        excluded: t.excluded,
        allowSubdomains: t.allowSubdomains ?? norm.allowSubdomains,
      };
    });

    if (!normalizedTargets.some((t) => !t.excluded)) {
      return NextResponse.json(
        { success: false, error: "At least one non-excluded scope target is required." },
        { status: 400 }
      );
    }

    // Validate every non-excluded target against Scope Guard before persisting
    for (const target of normalizedTargets) {
      if (!target.excluded) {
        await assertInScope(target.value, normalizedTargets, mode);
      }
    }

    let createdId = crypto.randomUUID();
    const now = new Date();
    let auditActorId: string | null = actorId;

    if (process.env.DATABASE_URL) {
      // Resolve user by email (safe for both uuid and integer users.id schemas)
      const dbUserId = await resolveDbUserIdByEmail(actorEmail);
      const ownerColType = await getColumnDataType("assessments", "owner_id");
      const validOwnerId = coerceIdForType(dbUserId, ownerColType);
      auditActorId = dbUserId !== null ? String(dbUserId) : actorId;

      const rawSql = getRawSql();
      if (!rawSql) {
        throw new Error("Database connection is not configured.");
      }

      // Single atomic PostgreSQL CTE transaction: omits id so DB default (uuid or serial/integer) applies
      const targetsPayload = JSON.stringify(
        normalizedTargets.map((t) => ({
          type: t.type,
          value: t.value,
          criticality: t.criticality,
          excluded: t.excluded,
        }))
      );

      const rows = (await rawSql(
        `WITH inserted_assessment AS (
          INSERT INTO assessments (
            owner_id,
            name,
            mode,
            status,
            rules_of_engagement,
            authorization_confirmed,
            authorization_note,
            created_at
          )
          VALUES ($1, $2, $3, 'DRAFT', $4, $5, $6, $7)
          RETURNING id
        ),
        inserted_targets AS (
          INSERT INTO scope_targets (
            assessment_id,
            type,
            value,
            criticality,
            excluded,
            verified
          )
          SELECT
            inserted_assessment.id,
            t.type,
            t.value,
            t.criticality,
            t.excluded,
            true
          FROM inserted_assessment,
          jsonb_to_recordset($8::jsonb) AS t(
            type text,
            value text,
            criticality int,
            excluded boolean
          )
        )
        SELECT id FROM inserted_assessment`,
        [
          validOwnerId,
          name,
          mode,
          rulesOfEngagement,
          authorizationConfirmed,
          authorizationNote,
          now.toISOString(),
          targetsPayload,
        ]
      )) as Array<{ id: string | number }>;

      if (!rows[0]?.id && rows[0]?.id !== 0) {
        throw new Error("Failed to persist assessment and scope targets.");
      }
      createdId = String(rows[0].id);
    } else {
      const store = getMemoryStore();
      store.assessments.push({
        id: createdId,
        ownerId: actorId,
        name,
        status: "DRAFT",
        mode,
        rulesOfEngagement,
        authorizationConfirmed,
        authorizationNote,
        startedAt: null,
        finishedAt: null,
        createdAt: now,
      });

      for (const t of normalizedTargets) {
        store.scopeTargets.push({
          id: crypto.randomUUID(),
          assessmentId: createdId,
          type: t.type,
          value: t.value,
          criticality: t.criticality,
          excluded: t.excluded,
          verified: true,
        });
      }
    }

    await logAuditEvent({
      actorType: "user",
      actorId: auditActorId,
      action: "CREATE_ASSESSMENT",
      entityType: "assessment",
      entityId: createdId,
      details: { name, mode, targetsCount: normalizedTargets.length },
      ip,
    });

    return NextResponse.json({
      success: true,
      data: { id: createdId, name, status: "DRAFT", mode },
    });
  } catch (err: any) {
    if (err instanceof ScopeViolationError) {
      await logAuditEvent({
        actorType: "user",
        actorId,
        action: "SCOPE_VIOLATION_BLOCKED",
        entityType: "assessment",
        entityId: "launch-rejected",
        details: {
          mode: requestedMode,
          target: err.target,
          code: err.code,
          reason: err.message,
        },
        ip,
      });
    }
    return NextResponse.json(
      { success: false, error: err.message, code: err instanceof ScopeViolationError ? err.code : undefined },
      { status: 400 }
    );
  }
}
