import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { toggleProviderSchema } from "@/lib/validation";
import { recordRealtimeEvent } from "@/lib/distribution";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = toggleProviderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "isActive boolean is required." }, { status: 400 });
  }

  try {
    const existing = await prisma.provider.findFirst({
      where: { OR: [{ id }, { code: id }] },
    });
    if (!existing) {
      return NextResponse.json({ error: "Provider not found." }, { status: 404 });
    }

    const updated = await prisma.provider.update({
      where: { id: existing.id },
      data: { isActive: parsed.data.isActive },
    });

    await recordRealtimeEvent(
      prisma,
      "PROVIDER_STATUS_CHANGED",
      `${updated.name} marked ${updated.isActive ? "ACTIVE" : "INACTIVE"}.`,
      updated.id
    );

    return NextResponse.json({ provider: updated });
  } catch (err) {
    console.error("PATCH /api/providers/[id] error:", err);
    return NextResponse.json({ error: "Failed to update provider status." }, { status: 500 });
  }
}
