import { NextRequest, NextResponse } from "next/server";
import { advanceAssessmentJob } from "@/lib/jobs/orchestrator";
import { auth } from "@/lib/auth";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if ((session.user as any).role === "VIEWER") {
      return NextResponse.json(
        { success: false, error: "Forbidden: VIEWER accounts cannot advance workflows." },
        { status: 403 }
      );
    }

    const { id } = await params;
    const result = await advanceAssessmentJob(id);

    return NextResponse.json({
      success: result.success,
      status: result.assessmentStatus,
      nextStep: result.nextStep,
      message: result.message,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  }
}
