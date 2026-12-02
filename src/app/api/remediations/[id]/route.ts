import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { getMemoryStore } from "@/lib/db/memory-store";
import { auth } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit/logger";
import { eq } from "drizzle-orm";

const UpdateRemediationSchema = z.object({
  status: z.enum(["proposed", "pending_approval", "approved", "rejected", "in_progress", "done", "verified"]),
});

export async function PATCH(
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
        { success: false, error: "Forbidden: VIEWER accounts cannot update remediations." },
        { status: 403 }
      );
    }

    const { id } = await params;
    const body = await req.json();
    const parsed = UpdateRemediationSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors[0]?.message || "Invalid status" },
        { status: 400 }
      );
    }

    const { status } = parsed.data;
    const actorId = (session.user as any).id || null;
    const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "127.0.0.1";
    let assessmentId: string | null = null;

    if (process.env.DATABASE_URL) {
      const [existing] = await db
        .select()
        .from(schema.remediations)
        .where(eq(schema.remediations.id, id))
        .limit(1);

      if (!existing) {
        return NextResponse.json({ success: false, error: "Remediation not found" }, { status: 404 });
      }

      if (existing.isSensitive && existing.status === "pending_approval" && status === "done") {
        return NextResponse.json(
          { success: false, error: "Sensitive remediation must be approved before marking done." },
          { status: 400 }
        );
      }

      await db
        .update(schema.remediations)
        .set({ status })
        .where(eq(schema.remediations.id, id));

      const [parentFinding] = await db
        .select()
        .from(schema.findings)
        .where(eq(schema.findings.id, existing.findingId))
        .limit(1);

      if (parentFinding) {
        assessmentId = parentFinding.assessmentId;
        if (status === "done" || status === "in_progress") {
          await db
            .update(schema.findings)
            .set({ status: "remediating" })
            .where(eq(schema.findings.id, parentFinding.id));
        }
      }
    } else {
      const store = getMemoryStore();
      const existing = store.remediations.find((r) => r.id === id);
      if (!existing) {
        return NextResponse.json({ success: false, error: "Remediation not found" }, { status: 404 });
      }

      if (existing.isSensitive && existing.status === "pending_approval" && status === "done") {
        return NextResponse.json(
          { success: false, error: "Sensitive remediation must be approved before marking done." },
          { status: 400 }
        );
      }

      existing.status = status;
      const parentFinding = store.findings.find((f) => f.id === existing.findingId);
      if (parentFinding) {
        assessmentId = parentFinding.assessmentId;
        if (status === "done" || status === "in_progress") {
          parentFinding.status = "remediating";
        }
      }
    }

    await logAuditEvent({
      actorType: "user",
      actorId,
      action: status === "done" ? "REMEDIATION_MARKED_DONE" : "REMEDIATION_STATUS_UPDATED",
      entityType: "remediation",
      entityId: id,
      details: { status, assessmentId },
      ip,
    });

    return NextResponse.json({ success: true, data: { id, status, assessmentId } });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
