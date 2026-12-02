import { NextResponse } from "next/server";
import { db, schema } from "@/lib/db";
import { getMemoryStore } from "@/lib/db/memory-store";
import { auth } from "@/lib/auth";
import { desc } from "drizzle-orm";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    let assessments: any[] = [];
    let assets: any[] = [];
    let findings: any[] = [];
    let riskScores: any[] = [];

    if (process.env.DATABASE_URL) {
      assessments = await db
        .select()
        .from(schema.assessments)
        .orderBy(desc(schema.assessments.createdAt));
      assets = await db.select().from(schema.assets);
      findings = await db.select().from(schema.findings);
      riskScores = await db.select().from(schema.riskScores);
    } else {
      const store = getMemoryStore();
      assessments = [...store.assessments].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      assets = store.assets;
      findings = store.findings;
      riskScores = store.riskScores;
    }

    const assetMap = new Map(assets.map((a) => [a.id, a]));
    const riskMap = new Map(riskScores.map((r) => [r.findingId, r]));

    const actionableFindings = findings.filter((f) => f.status !== "false_positive");
    const criticalHighCount = actionableFindings.filter(
      (f) => f.severity === "critical" || f.severity === "high"
    ).length;
    const resolvedCount = actionableFindings.filter((f) => f.status === "resolved").length;
    const resolutionRate =
      actionableFindings.length > 0
        ? Number(((resolvedCount / actionableFindings.length) * 100).toFixed(1))
        : 0;

    // Mean time to remediate across completed assessments with valid start/finish
    const completedWithTimes = assessments.filter(
      (a) => a.status === "COMPLETED" && a.startedAt && a.finishedAt
    );
    let mttrHours: number | null = null;
    if (completedWithTimes.length > 0) {
      const totalMs = completedWithTimes.reduce((sum, a) => {
        const diff = new Date(a.finishedAt).getTime() - new Date(a.startedAt).getTime();
        return sum + Math.max(0, diff);
      }, 0);
      mttrHours = Number((totalMs / completedWithTimes.length / 3600000).toFixed(2));
    }

    const severityCounts = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
    };
    for (const f of actionableFindings) {
      const sev = String(f.severity || "info").toLowerCase();
      if (sev in severityCounts) {
        severityCounts[sev as keyof typeof severityCounts]++;
      } else {
        severityCounts.info++;
      }
    }

    const severityData = [
      { name: "Critical", value: severityCounts.critical, color: "#ef4444" },
      { name: "High", value: severityCounts.high, color: "#f97316" },
      { name: "Medium", value: severityCounts.medium, color: "#eab308" },
      { name: "Low", value: severityCounts.low, color: "#3b82f6" },
      { name: "Info", value: severityCounts.info, color: "#6b7280" },
    ];

    const riskRankingData = actionableFindings
      .map((f) => {
        const rs = riskMap.get(f.id);
        const ast = assetMap.get(f.assetId);
        const score = typeof rs?.score === "number" ? rs.score : Math.round((f.cvss || 0) * 10);
        const shortName =
          f.title.length > 22 ? `${f.title.slice(0, 20)}...` : f.title;
        return {
          name: shortName,
          fullTitle: f.title,
          score: Number.isFinite(score) ? score : 0,
          asset: ast?.hostname || ast?.ip || "unknown",
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    // Trend grouped by assessment (chronological)
    const chronologicalAssessments = [...assessments].reverse().slice(-6);
    const trendData = chronologicalAssessments.map((a, idx) => {
      const assFindings = actionableFindings.filter((f) => f.assessmentId === a.id);
      const assResolved = assFindings.filter((f) => f.status === "resolved").length;
      const label = a.name.length > 12 ? `#${idx + 1} ${a.name.slice(0, 10)}..` : a.name;
      return {
        day: label,
        findings: assFindings.length,
        resolved: assResolved,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        assessments,
        kpis: {
          criticalHighCount,
          totalFindings: findings.length,
          totalActionable: actionableFindings.length,
          discoveredAssets: assets.length,
          inScopePercent: assets.length > 0 ? 100 : 0,
          assessmentsCount: assessments.length,
          completedCount: assessments.filter((a) => a.status === "COMPLETED").length,
          resolvedCount,
          resolutionRate,
          mttrHours,
        },
        severityData,
        riskRankingData,
        trendData,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
