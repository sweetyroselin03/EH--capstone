import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import {
  coerceIdForType,
  getColumnDataType,
  resolveDbUserIdByEmail,
} from "@/lib/db/helpers";
import { getMemoryStore } from "@/lib/db/memory-store";
import { auth } from "@/lib/auth";
import { eq, or, inArray } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";

const ApprovalDecisionSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().min(3, "A justification reason is required for approval or rejection."),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if ((session.user as any).role === "VIEWER") {
      return NextResponse.json(
        { success: false, error: "Forbidden: VIEWER accounts cannot approve or reject remediations." },
        { status: 403 }
      );
    }

    const { id } = await params;
    const body = await req.json();
    const parsed = ApprovalDecisionSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors[0]?.message || "Invalid approval payload" },
        { status: 400 }
      );
    }

    const { decision, reason } = parsed.data;
    const actorId = (session.user as any).id ? String((session.user as any).id) : null;
    const actorEmail = session.user.email || null;
    const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "127.0.0.1";
    const nextRemediationStatus = decision === "approved" ? "approved" : "rejected";
    let assessmentId: string | null = null;
    let remediationId = id;
    let auditActorId: string | null = actorId;

    if (process.env.DATABASE_URL) {
      const [approval] = await db
        .select()
        .from(schema.approvals)
        .where(or(eq(schema.approvals.id, id), eq(schema.approvals.remediationId, id)))
        .limit(1);

      remediationId = approval?.remediationId ? String(approval.remediationId) : id;

      const dbUserId = await resolveDbUserIdByEmail(actorEmail);
      const decidedByType = await getColumnDataType("approvals", "decided_by");
      const validDeciderId = coerceIdForType(dbUserId, decidedByType);
      auditActorId = dbUserId !== null ? String(dbUserId) : actorId;

      if (approval) {
        await db
          .update(schema.approvals)
          .set({
            decision,
            reason,
            decidedBy: validDeciderId as any,
            decidedAt: new Date(),
          })
          .where(eq(schema.approvals.id, approval.id));
      }

      const [updatedRem] = await db
        .update(schema.remediations)
        .set({ status: nextRemediationStatus })
        .where(eq(schema.remediations.id, remediationId))
        .returning();

      if (updatedRem) {
        const [parentFinding] = await db
          .select()
          .from(schema.findings)
          .where(eq(schema.findings.id, updatedRem.findingId))
          .limit(1);

        if (parentFinding) {
          assessmentId = parentFinding.assessmentId;
          if (decision === "approved" && parentFinding.status === "open") {
            await db
              .update(schema.findings)
              .set({ status: "remediating" })
              .where(eq(schema.findings.id, parentFinding.id));
          }

          // Check if all sensitive approvals for this assessment are now decided
          const assFindings = await db
            .select({ id: schema.findings.id })
            .from(schema.findings)
            .where(eq(schema.findings.assessmentId, parentFinding.assessmentId));
          const fIds = assFindings.map((f) => f.id);
          if (fIds.length > 0) {
            const assRems = await db
              .select()
              .from(schema.remediations)
              .where(inArray(schema.remediations.findingId, fIds));
            const sensIds = assRems.filter((r) => r.isSensitive).map((r) => r.id);
            if (sensIds.length > 0) {
              const appRows = await db
                .select()
                .from(schema.approvals)
                .where(inArray(schema.approvals.remediationId, sensIds));
              const hasPending = appRows.some((a) => !a.decision);
              if (!hasPending) {
                const [ass] = await db
                  .select()
                  .from(schema.assessments)
                  .where(eq(schema.assessments.id, parentFinding.assessmentId))
                  .limit(1);
                if (ass && ass.status === "AWAITING_APPROVAL") {
                  await db
                    .update(schema.assessments)
                    .set({ status: "REMEDIATING" })
                    .where(eq(schema.assessments.id, ass.id));
                }
              }
            }
          }
        }
      }
    } else {
      const store = getMemoryStore();
      const approval = store.approvals.find((a) => a.id === id || a.remediationId === id);
      remediationId = approval?.remediationId || id;

      if (approval) {
        approval.decision = decision;
        approval.reason = reason;
        approval.decidedBy = actorId;
        approval.decidedAt = new Date();
      }

      const rem = store.remediations.find((r) => r.id === remediationId);
      if (rem) {
        rem.status = nextRemediationStatus;
        const parentFinding = store.findings.find((f) => f.id === rem.findingId);
        if (parentFinding) {
          assessmentId = parentFinding.assessmentId;
          if (decision === "approved" && parentFinding.status === "open") {
            parentFinding.status = "remediating";
          }

          const fIds = new Set(
            store.findings
              .filter((f) => f.assessmentId === parentFinding.assessmentId)
              .map((f) => f.id)
          );
          const sensIds = new Set(
            store.remediations
              .filter((r) => fIds.has(r.findingId) && r.isSensitive)
              .map((r) => r.id)
          );
          const hasPending = store.approvals.some(
            (a) => sensIds.has(a.remediationId) && !a.decision
          );
          if (!hasPending) {
            const ass = store.assessments.find((a) => a.id === parentFinding.assessmentId);
            if (ass && ass.status === "AWAITING_APPROVAL") {
              ass.status = "REMEDIATING";
            }
          }
        }
      }
    }

    await logAuditEvent({
      actorType: "user",
      actorId: auditActorId,
      action: `REMEDIATION_${decision.toUpperCase()}`,
      entityType: "remediation",
      entityId: remediationId,
      details: { decision, reason, assessmentId },
      ip,
    });

    return NextResponse.json({
      success: true,
      data: { id: remediationId, decision, reason, assessmentId },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
