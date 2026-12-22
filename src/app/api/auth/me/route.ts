import { NextResponse } from "next/server";
import { getAdminSession, isAdminAuthConfigured } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = isAdminAuthConfigured();
  const session = configured ? await getAdminSession() : null;
  return NextResponse.json({
    configured,
    authenticated: Boolean(session),
    email: session?.email ?? null,
  });
}
