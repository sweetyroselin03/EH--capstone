import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/lib/db";
import { getMemoryStore } from "@/lib/db/memory-store";
import { auth } from "@/lib/auth";
import { eq } from "drizzle-orm";
import {
  generateReportJSON,
  generateReportCSV,
  generateExecutiveHTML,
  ReportData,
} from "@/lib/reports/generator";
import { generateReportPDFBuffer } from "@/lib/reports/pdf";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const format = (searchParams.get("format") || "json").toLowerCase();

    let assessment: any = null;
    let targets: any[] = [];
    let assets: any[] = [];
    let findings: any[] = [];

    if (process.env.DATABASE_URL) {
      const assRes = await db
        .select()
        .from(schema.assessments)
        .where(eq(schema.assessments.id, id));

      if (assRes.length > 0) {
        assessment = assRes[0];
        targets = await db
          .select()
          .from(schema.scopeTargets)
          .where(eq(schema.scopeTargets.assessmentId, id));
        const rawAssets = await db
          .select()
          .from(schema.assets)
          .where(eq(schema.assets.assessmentId, id));
        assets = await Promise.all(
          rawAssets.map(async (ast) => {
            const svcs = await db
              .select({ id: schema.services.id })
              .from(schema.services)
              .where(eq(schema.services.assetId, ast.id));
            return { ...ast, servicesCount: svcs.length };
          })
        );
        const rawFindings = await db
          .select()
          .from(schema.findings)
          .where(eq(schema.findings.assessmentId, id));
        findings = await Promise.all(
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
              riskScore: risk?.score ?? null,
              remediationTitle: rem?.title ?? null,
              remediationSteps: Array.isArray(rem?.steps) ? (rem.steps as string[]) : null,
              remediationStatus: rem?.status ?? null,
            };
          })
        );
      }
    } else {
      const store = getMemoryStore();
      const memAss = store.assessments.find((a) => a.id === id);
      if (memAss) {
        assessment = memAss;
        targets = store.scopeTargets.filter((t) => t.assessmentId === id);
        assets = store.assets
          .filter((a) => a.assessmentId === id)
          .map((ast) => ({
            ...ast,
            servicesCount: store.services.filter((s) => s.assetId === ast.id).length,
          }));
        findings = store.findings
          .filter((f) => f.assessmentId === id)
          .map((f) => {
            const risk = store.riskScores.find((r) => r.findingId === f.id);
            const rem = store.remediations.find((r) => r.findingId === f.id);
            return {
              ...f,
              riskScore: risk?.score ?? null,
              remediationTitle: rem?.title ?? null,
              remediationSteps: rem?.steps ?? null,
              remediationStatus: rem?.status ?? null,
            };
          });
      }
    }

    if (!assessment) {
      return NextResponse.json({ success: false, error: "Assessment not found" }, { status: 404 });
    }

    const totalFindings = findings.length;
    const critical = findings.filter((f) => f.severity === "critical").length;
    const high = findings.filter((f) => f.severity === "high").length;
    const medium = findings.filter((f) => f.severity === "medium").length;
    const low = findings.filter((f) => f.severity === "low").length;
    const info = findings.filter((f) => f.severity === "info").length;
    const resolved = findings.filter((f) => f.status === "resolved").length;
    const open = findings.filter((f) => f.status === "open" || f.status === "reopened" || f.status === "remediating").length;
    const falsePositive = findings.filter((f) => f.status === "false_positive").length;

    const activeScores = findings
      .filter((f) => f.status !== "false_positive" && typeof f.riskScore === "number")
      .map((f) => f.riskScore as number);
    const overallRiskScore =
      activeScores.length > 0
        ? Math.max(...activeScores)
        : critical > 0
        ? 94
        : high > 0
        ? 78
        : totalFindings > 0
        ? 45
        : 0;

    const reportData: ReportData = {
      assessment,
      scope: targets,
      assets: assets.map((a) => ({
        ...a,
        servicesCount: typeof a.servicesCount === "number" ? a.servicesCount : 0,
      })),
      findings,
      summary: {
        totalFindings,
        critical,
        high,
        medium,
        low,
        info,
        resolved,
        open,
        falsePositive,
        overallRiskScore,
      },
    };

    if (format === "csv") {
      const csv = generateReportCSV(reportData);
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="aeha-report-${id}.csv"`,
        },
      });
    }

    if (format === "pdf") {
      const pdfBuffer = await generateReportPDFBuffer(reportData);
      return new NextResponse(new Uint8Array(pdfBuffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="aeha-report-${id}.pdf"`,
        },
      });
    }

    if (format === "html") {
      const html = generateExecutiveHTML(reportData);
      return new NextResponse(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": `inline; filename="aeha-executive-report-${id}.html"`,
        },
      });
    }

    // Default JSON format
    const json = generateReportJSON(reportData);
    return new NextResponse(json, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="aeha-report-${id}.json"`,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
