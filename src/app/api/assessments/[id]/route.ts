import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/lib/db";
import { getMemoryStore } from "@/lib/db/memory-store";
import { getAuditLogs } from "@/lib/audit/logger";
import { auth } from "@/lib/auth";
import { eq } from "drizzle-orm";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    let assessment: any = null;
    let targets: any[] = [];
    let assetsWithServices: any[] = [];
    let findingsWithDetails: any[] = [];
    let pendingApprovals: any[] = [];

    if (process.env.DATABASE_URL) {
      const assessmentRes = await db
        .select()
        .from(schema.assessments)
        .where(eq(schema.assessments.id, id));

      if (assessmentRes.length === 0) {
        return NextResponse.json({ success: false, error: "Assessment not found" }, { status: 404 });
      }

      assessment = assessmentRes[0];
      targets = await db
        .select()
        .from(schema.scopeTargets)
        .where(eq(schema.scopeTargets.assessmentId, id));

      const rawAssets = await db
        .select()
        .from(schema.assets)
        .where(eq(schema.assets.assessmentId, id));

      assetsWithServices = await Promise.all(
        rawAssets.map(async (ast) => {
          const svcs = await db
            .select()
            .from(schema.services)
            .where(eq(schema.services.assetId, ast.id));
          return { ...ast, services: svcs };
        })
      );

      const rawFindings = await db
        .select()
        .from(schema.findings)
        .where(eq(schema.findings.assessmentId, id));

      findingsWithDetails = await Promise.all(
        rawFindings.map(async (f) => {
          const [risk] = await db
            .select()
            .from(schema.riskScores)
            .where(eq(schema.riskScores.findingId, f.id));
          const [rem] = await db
            .select()
            .from(schema.remediations)
            .where(eq(schema.remediations.findingId, f.id));
          return {
            ...f,
            riskScore: risk || null,
            remediation: rem || null,
          };
        })
      );

      const sensitiveRemediations = findingsWithDetails
        .map((f) => f.remediation)
        .filter((r) => r && r.isSensitive);

      pendingApprovals = await Promise.all(
        sensitiveRemediations.map(async (rem: any) => {
          const [app] = await db
            .select()
            .from(schema.approvals)
            .where(eq(schema.approvals.remediationId, rem.id));
          return {
            id: app?.id || rem.id,
            remediationId: rem.id,
            title: rem.title,
            isSensitive: rem.isSensitive,
            status: rem.status,
            decision: app?.decision || null,
            reason: app?.reason || null,
            decidedAt: app?.decidedAt || null,
          };
        })
      );
    } else {
      const store = getMemoryStore();
      assessment = store.assessments.find((a) => a.id === id) || null;
      if (!assessment) {
        return NextResponse.json({ success: false, error: "Assessment not found" }, { status: 404 });
      }

      targets = store.scopeTargets.filter((t) => t.assessmentId === id);
      const rawAssets = store.assets.filter((a) => a.assessmentId === id);
      assetsWithServices = rawAssets.map((ast) => ({
        ...ast,
        services: store.services.filter((s) => s.assetId === ast.id),
      }));

      const rawFindings = store.findings.filter((f) => f.assessmentId === id);
      findingsWithDetails = rawFindings.map((f) => ({
        ...f,
        riskScore: store.riskScores.find((r) => r.findingId === f.id) || null,
        remediation: store.remediations.find((r) => r.findingId === f.id) || null,
      }));

      const sensitiveRemediations = findingsWithDetails
        .map((f) => f.remediation)
        .filter((r) => r && r.isSensitive);

      pendingApprovals = sensitiveRemediations.map((rem: any) => {
        const app = store.approvals.find((a) => a.remediationId === rem.id);
        return {
          id: app?.id || rem.id,
          remediationId: rem.id,
          title: rem.title,
          isSensitive: rem.isSensitive,
          status: rem.status,
          decision: app?.decision || null,
          reason: app?.reason || null,
          decidedAt: app?.decidedAt || null,
        };
      });
    }

    // Filter audit logs relevant to this assessment and its child entities
    const relatedIds = new Set<string>([String(id)]);
    for (const f of findingsWithDetails) {
      relatedIds.add(String(f.id));
      if (f.remediation?.id) relatedIds.add(String(f.remediation.id));
    }
    for (const app of pendingApprovals) {
      relatedIds.add(String(app.id));
      if (app.remediationId) relatedIds.add(String(app.remediationId));
    }

    const allLogs = await getAuditLogs();
    const assessmentAuditLogs = allLogs.filter(
      (log) =>
        relatedIds.has(String(log.entityId)) ||
        (log.details && String(log.details.assessmentId) === String(id))
    );

    return NextResponse.json({
      success: true,
      data: {
        assessment,
        targets,
        assets: assetsWithServices,
        findings: findingsWithDetails,
        approvals: pendingApprovals,
        auditLogs: assessmentAuditLogs,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
