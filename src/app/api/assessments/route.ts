import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { getMemoryStore } from "@/lib/db/memory-store";
import { logAuditEvent } from "@/lib/audit/logger";
import { assertInScope, normalizeScopeTargetInput, ScopeViolationError } from "@/lib/scope/guard";
import { ASSESSMENT_MODES, TARGET_TYPES } from "@/lib/scope/constants";
import { auth } from "@/lib/auth";
import { desc, eq } from "drizzle-orm";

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
  let requestedMode: string = "demo";

  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any).role;
    actorId = (session.user as any).id || null;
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

    const createdId = crypto.randomUUID();
    const now = new Date();

    if (process.env.DATABASE_URL) {
      // Only link ownerId if the user exists in DB (env-fallback users may not exist in users table)
      let validOwnerId: string | null = null;
      if (actorId) {
        const existingUser = await db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.id, actorId))
          .limit(1);
        if (existingUser.length > 0) {
          validOwnerId = existingUser[0].id;
        }
      }

      // Atomic Neon HTTP transaction via db.batch()
      await db.batch([
        db.insert(schema.assessments).values({
          id: createdId,
          ownerId: validOwnerId,
          name,
          mode,
          status: "DRAFT",
          rulesOfEngagement,
          authorizationConfirmed,
          authorizationNote,
          createdAt: now,
        }),
        db.insert(schema.scopeTargets).values(
          normalizedTargets.map((t) => ({
            assessmentId: createdId,
            type: t.type,
            value: t.value,
            criticality: t.criticality,
            excluded: t.excluded,
            verified: true,
          }))
        ),
      ]);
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
      actorId,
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
