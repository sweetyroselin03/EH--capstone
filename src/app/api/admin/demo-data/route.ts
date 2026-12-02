import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { runSeed } from "@/lib/db/seed";

const DemoDataActionSchema = z.object({
  action: z.enum(["load", "reset"]),
});

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if ((session.user as any).role !== "ADMIN") {
      return NextResponse.json(
        { success: false, error: "Forbidden: Administrator privileges required." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = DemoDataActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
    }

    const reset = parsed.data.action === "reset";
    const result = await runSeed({ reset, actorEmail: session.user.email || undefined });

    return NextResponse.json({
      success: true,
      ...result,
      message: reset
        ? "Demo dataset reset and re-seeded cleanly with verified audit chain."
        : result.alreadyPopulated
        ? "Demo data is already populated."
        : "Demo dataset loaded successfully.",
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
