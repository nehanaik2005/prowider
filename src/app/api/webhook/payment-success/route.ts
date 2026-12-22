import { NextRequest, NextResponse } from "next/server";
import { webhookPayloadSchema } from "@/lib/validation";
import { getWebhookSecret, verifyWebhookSignature } from "@/lib/webhook";
import {
  processVerifiedWebhookEvent,
  recordInvalidSignatureWebhook,
} from "@/lib/subscriptions";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const secret = getWebhookSecret();
  if (!secret) {
    return NextResponse.json(
      { error: "Webhook secret is not configured on the server (WEBHOOK_SECRET)." },
      { status: 500 }
    );
  }

  const rawBody = await req.text();
  const signatureHeader =
    req.headers.get("x-webhook-signature") ?? req.headers.get("x-prowider-signature");

  const valid = verifyWebhookSignature(rawBody, signatureHeader, secret);
  if (!valid) {
    const result = await recordInvalidSignatureWebhook(
      rawBody,
      signatureHeader
        ? "Invalid webhook HMAC-SHA256 signature."
        : "Missing x-webhook-signature header."
    );
    return NextResponse.json(
      { error: result.message, outcome: result.outcome, eventRecordId: result.eventRecordId },
      { status: result.httpStatus }
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON webhook payload." }, { status: 400 });
  }

  const parsed = webhookPayloadSchema.safeParse(jsonBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid webhook payload schema." },
      { status: 400 }
    );
  }

  try {
    const result = await processVerifiedWebhookEvent(parsed.data);
    return NextResponse.json(
      {
        outcome: result.outcome,
        message: result.message,
        eventRecordId: result.eventRecordId,
        quotaReset: result.quotaReset ?? false,
        providerName: result.providerName,
      },
      { status: result.httpStatus }
    );
  } catch (err) {
    console.error("POST /api/webhook/payment-success error:", err);
    return NextResponse.json(
      { error: "Failed to process webhook event." },
      { status: 500 }
    );
  }
}
