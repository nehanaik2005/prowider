import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { retryPendingAllocations } from "@/lib/distribution";

export const dynamic = "force-dynamic";

export async function POST() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  try {
    const summary = await retryPendingAllocations();
    return NextResponse.json(summary);
  } catch (err) {
    console.error("POST /api/test-tools/retry-allocations error:", err);
    return NextResponse.json({ error: "Failed to retry pending allocations." }, { status: 500 });
  }
}
