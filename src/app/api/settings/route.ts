import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, ensureDbReady, schema } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getAIProviderConfig } from "@/lib/ai/provider";
import { DEFAULT_RISK_WEIGHTS } from "@/lib/risk/scorer";
import { logAuditEvent } from "@/lib/audit/logger";
import { eq } from "drizzle-orm";

const RiskWeightsSchema = z
  .object({
    severityWeight: z.number().min(10).max(80),
    exposureWeight: z.number().min(10).max(60),
    criticalityWeight: z.number().min(10).max(60),
  })
  .refine(
    (d) => Math.round(d.severityWeight + d.exposureWeight + d.criticalityWeight) === 100,
    { message: "Weights must sum to 100%." }
  );

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await ensureDbReady();
    const aiConfig = getAIProviderConfig();

    const rows = await db
      .select()
      .from(schema.systemSettings)
      .where(eq(schema.systemSettings.key, "risk_weights"))
      .limit(1);

    const savedWeights = (rows[0]?.value as any) || {
      severityWeight: Math.round(DEFAULT_RISK_WEIGHTS.severityWeight * 100),
      exposureWeight: Math.round(DEFAULT_RISK_WEIGHTS.exposureWeight * 100),
      criticalityWeight: Math.round(DEFAULT_RISK_WEIGHTS.criticalityWeight * 100),
    };

    return NextResponse.json({
      success: true,
      data: {
        ai: aiConfig,
        riskWeights: savedWeights,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if ((session.user as any).role === "VIEWER") {
      return NextResponse.json(
        { success: false, error: "Forbidden: VIEWER accounts cannot modify settings." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = RiskWeightsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.errors[0]?.message || "Invalid weights" },
        { status: 400 }
      );
    }

    await ensureDbReady();
    await db
      .insert(schema.systemSettings)
      .values({
        key: "risk_weights",
        value: parsed.data,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.systemSettings.key,
        set: { value: parsed.data, updatedAt: new Date() },
      });

    await logAuditEvent({
      actorType: "user",
      action: "SETTINGS_UPDATED",
      entityType: "system_settings",
      entityId: "risk_weights",
      details: parsed.data,
    });

    return NextResponse.json({ success: true, data: parsed.data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
