import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { computeWebhookSignature, getWebhookSecret } from "@/lib/webhook";
import { createPendingSubscription } from "@/lib/subscriptions";
import { POST as webhookPostHandler } from "@/app/api/webhook/payment-success/route";

export const dynamic = "force-dynamic";

const simulateSchema = z.object({
  scenario: z.enum(["SUCCESS", "FAILED", "DUPLICATE", "INVALID_SIGNATURE"]),
  providerId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const secret = getWebhookSecret();
  if (!secret) {
    return NextResponse.json(
      { error: "WEBHOOK_SECRET is not configured on the server." },
      { status: 500 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = simulateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid webhook simulation scenario." }, { status: 400 });
  }

  const { scenario, providerId } = parsed.data;

  // Dispatch directly to the actual webhook route handler via a real NextRequest
  // so the exact signature verification, parsing, transaction, and idempotency code runs!
  async function invokeWebhook(payload: object, signature: string) {
    const rawBody = JSON.stringify(payload);
    const simulatedReq = new NextRequest("http://localhost/api/webhook/payment-success", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-signature": signature,
      },
      body: rawBody,
    });
    const res = await webhookPostHandler(simulatedReq);
    const json = await res.json();
    return { status: res.status, body: json };
  }

  try {
    if (scenario === "DUPLICATE") {
      // Reuse the latest successfully processed canonical event if available; otherwise create and send twice!
      const existing = await prisma.webhookEvent.findFirst({
        where: {
          signatureValid: true,
          idempotencyKey: { not: null },
          eventType: "payment.succeeded",
        },
        orderBy: { createdAt: "desc" },
      });

      let payload: Record<string, unknown>;
      let createdFirst = false;

      if (existing && existing.payload && typeof existing.payload === "object") {
        payload = existing.payload as Record<string, unknown>;
      } else {
        const targetProvider = providerId
          ? await prisma.provider.findFirst({ where: { OR: [{ id: providerId }, { code: providerId }] } })
          : await prisma.provider.findFirst({ orderBy: { code: "asc" } });
        if (!targetProvider) {
          return NextResponse.json({ error: "No provider found." }, { status: 404 });
        }
        const { subscription, payment } = await createPendingSubscription({
          providerId: targetProvider.id,
          isTestData: true,
        });
        payload = {
          eventId: `evt_dup_${crypto.randomBytes(6).toString("hex")}`,
          eventType: "payment.succeeded",
          subscriptionId: subscription.id,
          paymentId: payment.externalPaymentId,
          amountCents: payment.amountCents,
          currency: payment.currency,
          timestamp: new Date().toISOString(),
        };
        const firstSig = computeWebhookSignature(JSON.stringify(payload), secret);
        await invokeWebhook(payload, firstSig);
        createdFirst = true;
      }

      const rawBody = JSON.stringify(payload);
      const validSig = computeWebhookSignature(rawBody, secret);
      const duplicateResponse = await invokeWebhook(payload, validSig);

      return NextResponse.json({
        scenario,
        createdFirstEvent: createdFirst,
        eventId: payload.eventId,
        webhookHttpStatus: duplicateResponse.status,
        result: duplicateResponse.body,
      });
    }

    const targetProvider = providerId
      ? await prisma.provider.findFirst({ where: { OR: [{ id: providerId }, { code: providerId }] } })
      : await prisma.provider.findFirst({ orderBy: { code: "asc" } });

    if (!targetProvider) {
      return NextResponse.json({ error: "Provider not found." }, { status: 404 });
    }

    const { subscription, payment } = await createPendingSubscription({
      providerId: targetProvider.id,
      isTestData: true,
    });

    const eventId = `evt_${scenario.toLowerCase()}_${crypto.randomBytes(6).toString("hex")}`;
    const payload =
      scenario === "FAILED"
        ? {
            eventId,
            eventType: "payment.failed",
            subscriptionId: subscription.id,
            paymentId: payment.externalPaymentId,
            amountCents: payment.amountCents,
            currency: payment.currency,
            failureReason: "Simulated card decline (insufficient funds).",
            timestamp: new Date().toISOString(),
          }
        : {
            eventId,
            eventType: "payment.succeeded",
            subscriptionId: subscription.id,
            paymentId: payment.externalPaymentId,
            amountCents: payment.amountCents,
            currency: payment.currency,
            timestamp: new Date().toISOString(),
          };

    const rawBody = JSON.stringify(payload);
    const signature =
      scenario === "INVALID_SIGNATURE"
        ? "0".repeat(64) // Intentionally invalid 64-char hex HMAC signature
        : computeWebhookSignature(rawBody, secret);

    const response = await invokeWebhook(payload, signature);

    return NextResponse.json({
      scenario,
      providerName: targetProvider.name,
      subscriptionId: subscription.id,
      paymentId: payment.externalPaymentId,
      eventId,
      webhookHttpStatus: response.status,
      result: response.body,
    });
  } catch (err) {
    console.error("POST /api/test-tools/simulate-webhook error:", err);
    return NextResponse.json({ error: "Webhook simulation failed." }, { status: 500 });
  }
}
