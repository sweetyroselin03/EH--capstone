import { NextRequest, NextResponse } from "next/server";
import { db, schema } from "@/lib/db";
import { getMemoryStore } from "@/lib/db/memory-store";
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

    if (process.env.DATABASE_URL) {
      const [finding] = await db
        .select()
        .from(schema.findings)
        .where(eq(schema.findings.id, id))
        .limit(1);

      if (!finding) {
        return NextResponse.json({ success: false, error: "Finding not found" }, { status: 404 });
      }

      const [asset] = await db
        .select()
        .from(schema.assets)
        .where(eq(schema.assets.id, finding.assetId))
        .limit(1);

      const [riskScore] = await db
        .select()
        .from(schema.riskScores)
        .where(eq(schema.riskScores.findingId, finding.id))
        .limit(1);

      const [remediation] = await db
        .select()
        .from(schema.remediations)
        .where(eq(schema.remediations.findingId, finding.id))
        .limit(1);

      return NextResponse.json({
        success: true,
        data: {
          ...finding,
          asset: asset || null,
          riskScore: riskScore || null,
          remediation: remediation || null,
        },
      });
    }

    const store = getMemoryStore();
    const finding = store.findings.find((f) => f.id === id);
    if (!finding) {
      return NextResponse.json({ success: false, error: "Finding not found" }, { status: 404 });
    }

    const asset = store.assets.find((a) => a.id === finding.assetId) || null;
    const riskScore = store.riskScores.find((r) => r.findingId === finding.id) || null;
    const remediation = store.remediations.find((r) => r.findingId === finding.id) || null;

    return NextResponse.json({
      success: true,
      data: {
        ...finding,
        asset,
        riskScore,
        remediation,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
