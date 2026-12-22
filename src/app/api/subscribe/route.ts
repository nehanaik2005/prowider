import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { subscribeSchema } from "@/lib/validation";
import { createPendingSubscription } from "@/lib/subscriptions";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Ordinary visitors must not be able to create/activate provider subscriptions.
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid subscription payload." },
      { status: 400 }
    );
  }

  try {
    const { subscription, payment, provider } = await createPendingSubscription(parsed.data);
    return NextResponse.json(
      {
        message: `Pending subscription created for ${provider.name}. Awaiting verified payment webhook to activate.`,
        subscription: {
          id: subscription.id,
          providerId: provider.id,
          providerName: provider.name,
          planName: subscription.planName,
          amountCents: subscription.amountCents,
          currency: subscription.currency,
          status: subscription.status,
          targetYear: subscription.targetYear,
          targetMonth: subscription.targetMonth,
          createdAt: subscription.createdAt.toISOString(),
        },
        payment: {
          id: payment.id,
          externalPaymentId: payment.externalPaymentId,
          status: payment.status,
          amountCents: payment.amountCents,
          currency: payment.currency,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create subscription.";
    return NextResponse.json({ error: msg }, { status: msg.includes("not found") ? 404 : 500 });
  }
}
