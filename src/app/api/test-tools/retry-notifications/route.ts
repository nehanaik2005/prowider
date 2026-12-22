import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { retryFailedNotifications } from "@/lib/distribution";

export const dynamic = "force-dynamic";

export async function POST() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  try {
    const summary = await retryFailedNotifications();
    return NextResponse.json(summary);
  } catch (err) {
    console.error("POST /api/test-tools/retry-notifications error:", err);
    return NextResponse.json({ error: "Failed to retry notifications." }, { status: 500 });
  }
}
