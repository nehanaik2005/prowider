import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { getDashboardData } from "@/lib/dashboard-data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const sp = req.nextUrl.searchParams;
  const rawStatus = sp.get("status") ?? "ALL";
  const status =
    rawStatus === "ALLOCATED" || rawStatus === "PENDING_ALLOCATION" ? rawStatus : "ALL";

  try {
    const data = await getDashboardData({
      search: sp.get("search") ?? "",
      serviceId: sp.get("serviceId") ?? "ALL",
      status,
      page: Number(sp.get("page") ?? "1"),
      pageSize: Number(sp.get("pageSize") ?? "10"),
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("GET /api/dashboard error:", err);
    return NextResponse.json({ error: "Failed to load dashboard data." }, { status: 500 });
  }
}
