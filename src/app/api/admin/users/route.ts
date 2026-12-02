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

    if ((session.user as any).role !== "ADMIN") {
      return NextResponse.json(
        { success: false, error: "Access denied. Administrator privileges required." },
        { status: 403 }
      );
    }

    if (process.env.DATABASE_URL) {
      const allUsers = await db
        .select({
          id: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          role: schema.users.role,
          status: schema.users.status,
          createdAt: schema.users.createdAt,
        })
        .from(schema.users)
        .orderBy(desc(schema.users.createdAt));

      const pendingInvites = await db
        .select()
        .from(schema.invites)
        .orderBy(desc(schema.invites.createdAt));

      return NextResponse.json({
        success: true,
        users: allUsers,
        invites: pendingInvites,
      });
    }

    const store = getMemoryStore();
    return NextResponse.json({
      success: true,
      users: store.users.map(({ passwordHash: _ph, ...rest }) => rest),
      invites: store.invites,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
