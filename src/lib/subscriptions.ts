import {
  PaymentStatus,
  Prisma,
  SubscriptionStatus,
  WebhookEventStatus,
} from "@prisma/client";
import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { getCurrentPeriod } from "@/lib/period";
import { recordRealtimeEvent } from "@/lib/distribution";

// Advisory lock key for subscription/payment webhook processing
const WEBHOOK_LOCK_KEY = BigInt(7429002);

export async function createPendingSubscription(input: {
  providerId: string;
  planName?: string;
  amountCents?: number;
  currency?: string;
  targetYear?: number;
  targetMonth?: number;
  isTestData?: boolean;
}) {
  const period = getCurrentPeriod();
  const year = input.targetYear ?? period.year;
  const month = input.targetMonth ?? period.month;

  const provider = await prisma.provider.findFirst({
    where: {
      OR: [{ id: input.providerId }, { code: input.providerId }],
    },
  });
  if (!provider) {
    throw new Error("Provider not found.");
  }

  const externalPaymentId = `pay_${crypto.randomBytes(10).toString("hex")}`;
  const amountCents = input.amountCents ?? 99900;
  const currency = (input.currency ?? "INR").toUpperCase();
  const planName = input.planName ?? "Monthly Pro - 10 Leads";

  return prisma.$transaction(async (tx) => {
    const subscription = await tx.subscription.create({
      data: {
        providerId: provider.id,
        planName,
        amountCents,
        currency,
        status: SubscriptionStatus.PENDING,
        targetYear: year,
        targetMonth: month,
        isTestData: Boolean(input.isTestData),
      },
      include: { provider: true },
    });

    const payment = await tx.paymentRecord.create({
      data: {
        subscriptionId: subscription.id,
        providerId: provider.id,
        externalPaymentId,
        amountCents,
        currency,
        status: PaymentStatus.PENDING,
      },
    });

    await recordRealtimeEvent(
      tx,
      "SUBSCRIPTION_PENDING",
      `Pending subscription created for ${provider.name} (${externalPaymentId}).`,
      subscription.id
    );

    return { subscription, payment, provider };
  });
}

export interface WebhookProcessResult {
  httpStatus: number;
  outcome: "PROCESSED" | "DUPLICATE" | "FAILED" | "INVALID_SIGNATURE";
  message: string;
  eventRecordId: string;
  quotaReset?: boolean;
  providerName?: string;
}

export async function recordInvalidSignatureWebhook(
  rawBody: string,
  errorMessage: string
): Promise<WebhookProcessResult> {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    parsed = { rawBody: rawBody.slice(0, 1000) };
  }

  const eventId =
    typeof parsed.eventId === "string" && parsed.eventId.trim()
      ? parsed.eventId.trim()
      : `unknown_${crypto.randomBytes(6).toString("hex")}`;

  const event = await prisma.webhookEvent.create({
    data: {
      eventId,
      idempotencyKey: null, // Never consume an idempotency key for an unauthenticated attempt
      eventType: typeof parsed.eventType === "string" ? parsed.eventType : "unknown",
      paymentId: typeof parsed.paymentId === "string" ? parsed.paymentId : null,
      subscriptionId: typeof parsed.subscriptionId === "string" ? parsed.subscriptionId : null,
      signatureValid: false,
      payload: parsed as Prisma.InputJsonValue,
      status: WebhookEventStatus.INVALID_SIGNATURE,
      errorMessage,
    },
  });

  await recordRealtimeEvent(
    prisma,
    "WEBHOOK_INVALID_SIGNATURE",
    `Rejected webhook ${eventId}: invalid signature.`,
    event.id
  );

  return {
    httpStatus: 401,
    outcome: "INVALID_SIGNATURE",
    message: errorMessage,
    eventRecordId: event.id,
  };
}

export async function processVerifiedWebhookEvent(payload: {
  eventId: string;
  eventType: "payment.succeeded" | "payment.failed";
  subscriptionId: string;
  paymentId: string;
  amountCents?: number;
  currency?: string;
  failureReason?: string;
  timestamp?: string;
}): Promise<WebhookProcessResult> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${WEBHOOK_LOCK_KEY})`;

        // Check if canonical event with this eventId was already processed
        const existingCanonical = await tx.webhookEvent.findUnique({
          where: { idempotencyKey: payload.eventId },
          select: { id: true, status: true },
        });

        if (existingCanonical) {
          const dupAudit = await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              idempotencyKey: null,
              eventType: payload.eventType,
              paymentId: payload.paymentId,
              subscriptionId: payload.subscriptionId,
              signatureValid: true,
              payload: payload as unknown as Prisma.InputJsonValue,
              status: WebhookEventStatus.DUPLICATE,
              errorMessage: "Duplicate webhook event ignored. Subscription and quota were not modified.",
              processedAt: new Date(),
            },
          });

          await recordRealtimeEvent(
            tx,
            "WEBHOOK_DUPLICATE",
            `Ignored duplicate webhook ${payload.eventId}; quota unchanged.`,
            dupAudit.id
          );

          return {
            httpStatus: 200,
            outcome: "DUPLICATE" as const,
            message: "Duplicate webhook event ignored. Quota was not reset.",
            eventRecordId: dupAudit.id,
            quotaReset: false,
          };
        }

        // Look up subscription and payment record
        const subscription = await tx.subscription.findUnique({
          where: { id: payload.subscriptionId },
          include: { provider: true },
        });
        if (!subscription) {
          const failedEvent = await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              idempotencyKey: payload.eventId,
              eventType: payload.eventType,
              paymentId: payload.paymentId,
              subscriptionId: payload.subscriptionId,
              signatureValid: true,
              payload: payload as unknown as Prisma.InputJsonValue,
              status: WebhookEventStatus.FAILED,
              errorMessage: "Subscription not found.",
              processedAt: new Date(),
            },
          });
          return {
            httpStatus: 404,
            outcome: "FAILED" as const,
            message: "Subscription not found.",
            eventRecordId: failedEvent.id,
          };
        }

        const payment = await tx.paymentRecord.findFirst({
          where: {
            OR: [
              { id: payload.paymentId },
              { externalPaymentId: payload.paymentId },
            ],
            subscriptionId: subscription.id,
          },
        });
        if (!payment) {
          const failedEvent = await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              idempotencyKey: payload.eventId,
              eventType: payload.eventType,
              paymentId: payload.paymentId,
              subscriptionId: payload.subscriptionId,
              signatureValid: true,
              payload: payload as unknown as Prisma.InputJsonValue,
              status: WebhookEventStatus.FAILED,
              errorMessage: "Payment record not found for subscription.",
              processedAt: new Date(),
            },
          });
          return {
            httpStatus: 404,
            outcome: "FAILED" as const,
            message: "Payment record not found for subscription.",
            eventRecordId: failedEvent.id,
          };
        }

        if (payload.eventType === "payment.failed") {
          // Only mark as failed if it has not already succeeded
          if (payment.status !== PaymentStatus.SUCCEEDED) {
            await tx.paymentRecord.update({
              where: { id: payment.id },
              data: {
                status: PaymentStatus.FAILED,
                failureReason: payload.failureReason ?? "Payment declined by payment gateway.",
              },
            });
            await tx.subscription.update({
              where: { id: subscription.id },
              data: { status: SubscriptionStatus.FAILED },
            });
          }

          const eventRecord = await tx.webhookEvent.create({
            data: {
              eventId: payload.eventId,
              idempotencyKey: payload.eventId,
              eventType: payload.eventType,
              paymentId: payment.externalPaymentId,
              subscriptionId: subscription.id,
              signatureValid: true,
              payload: payload as unknown as Prisma.InputJsonValue,
              status: WebhookEventStatus.PROCESSED,
              errorMessage: payload.failureReason ?? "Payment failed; quota untouched.",
              processedAt: new Date(),
            },
          });

          await recordRealtimeEvent(
            tx,
            "WEBHOOK_PAYMENT_FAILED",
            `Payment failed for ${subscription.provider.name} (${payment.externalPaymentId}). Quota unchanged.`,
            eventRecord.id
          );

          return {
            httpStatus: 200,
            outcome: "PROCESSED" as const,
            message: `Payment failure recorded for ${subscription.provider.name}. Subscription not activated and quota unchanged.`,
            eventRecordId: eventRecord.id,
            quotaReset: false,
            providerName: subscription.provider.name,
          };
        }

        // Handle payment.succeeded:
        // If this payment/subscription was already activated earlier, do NOT reset quota again!
        const alreadyActivated =
          subscription.status === SubscriptionStatus.ACTIVE ||
          payment.status === PaymentStatus.SUCCEEDED;

        if (!alreadyActivated) {
          await tx.paymentRecord.update({
            where: { id: payment.id },
            data: {
              status: PaymentStatus.SUCCEEDED,
              paidAt: new Date(),
              failureReason: null,
            },
          });

          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              status: SubscriptionStatus.ACTIVE,
              activatedAt: new Date(),
            },
          });

          // Reset the provider's monthly quota to 10 ONLY upon initial successful activation.
          await tx.providerMonthlyQuota.upsert({
            where: {
              providerId_year_month: {
                providerId: subscription.providerId,
                year: subscription.targetYear,
                month: subscription.targetMonth,
              },
            },
            update: {
              quotaLimit: 10,
              receivedCount: 0,
            },
            create: {
              providerId: subscription.providerId,
              year: subscription.targetYear,
              month: subscription.targetMonth,
              quotaLimit: 10,
              receivedCount: 0,
            },
          });
        }

        const eventRecord = await tx.webhookEvent.create({
          data: {
            eventId: payload.eventId,
            idempotencyKey: payload.eventId,
            eventType: payload.eventType,
            paymentId: payment.externalPaymentId,
            subscriptionId: subscription.id,
            signatureValid: true,
            payload: payload as unknown as Prisma.InputJsonValue,
            status: WebhookEventStatus.PROCESSED,
            errorMessage: alreadyActivated
              ? "Subscription was already active; quota was not reset again."
              : null,
            processedAt: new Date(),
          },
        });

        await recordRealtimeEvent(
          tx,
          "SUBSCRIPTION_ACTIVATED",
          alreadyActivated
            ? `Webhook ${payload.eventId} processed; ${subscription.provider.name} subscription already active.`
            : `Subscription activated for ${subscription.provider.name}. Monthly quota reset to 10 remaining.`,
          subscription.id
        );

        return {
          httpStatus: 200,
          outcome: "PROCESSED" as const,
          message: alreadyActivated
            ? `Subscription for ${subscription.provider.name} was already active; quota was not reset repeatedly.`
            : `Subscription activated for ${subscription.provider.name} and monthly quota reset to 10.`,
          eventRecordId: eventRecord.id,
          quotaReset: !alreadyActivated,
          providerName: subscription.provider.name,
        };
      },
      { maxWait: 15000, timeout: 20000 }
    );
  } catch (err) {
    // Defense-in-depth if unique constraint on idempotencyKey triggers under simultaneous delivery
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const dupAudit = await prisma.webhookEvent.create({
        data: {
          eventId: payload.eventId,
          idempotencyKey: null,
          eventType: payload.eventType,
          paymentId: payload.paymentId,
          subscriptionId: payload.subscriptionId,
          signatureValid: true,
          payload: payload as unknown as Prisma.InputJsonValue,
          status: WebhookEventStatus.DUPLICATE,
          errorMessage: "Duplicate concurrent webhook blocked by database unique constraint.",
          processedAt: new Date(),
        },
      });
      return {
        httpStatus: 200,
        outcome: "DUPLICATE",
        message: "Duplicate webhook event ignored. Quota was not reset.",
        eventRecordId: dupAudit.id,
        quotaReset: false,
      };
    }
    throw err;
  }
}
