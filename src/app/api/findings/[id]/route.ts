import { NextRequest, NextResponse } from "next/server";
import { db, ensureDbReady, schema } from "@/lib/db";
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
    await ensureDbReady();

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
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
