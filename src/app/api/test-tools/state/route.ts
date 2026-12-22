import { NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { requireAdminApi } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentPeriod } from "@/lib/period";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const period = getCurrentPeriod();

  try {
    const [providers, services, pendingLeads, subscriptions, webhookEvents, notificationFailures, rotationStates] =
      await Promise.all([
        prisma.provider.findMany({
          orderBy: { code: "asc" },
          include: {
            monthlyQuotas: { where: { year: period.year, month: period.month } },
            serviceLinks: { include: { service: true } },
          },
        }),
        prisma.service.findMany({ orderBy: { code: "asc" } }),
        prisma.lead.findMany({
          where: { status: LeadStatus.PENDING_ALLOCATION },
          include: { service: true },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.subscription.findMany({
          include: { provider: true, paymentRecords: true },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
        prisma.webhookEvent.findMany({
          orderBy: { createdAt: "desc" },
          take: 30,
        }),
        prisma.notificationFailure.findMany({
          include: {
            lead: { include: { service: true } },
            provider: true,
          },
          orderBy: [{ resolved: "asc" }, { createdAt: "desc" }],
          take: 30,
        }),
        prisma.rotationState.findMany({
          include: { service: true },
          orderBy: { service: { code: "asc" } },
        }),
      ]);

    return NextResponse.json({
      period,
      services,
      providers: providers.map((p) => {
        const q = p.monthlyQuotas[0];
        const limit = q?.quotaLimit ?? p.monthlyQuotaLimit;
        const received = q?.receivedCount ?? 0;
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          isActive: p.isActive,
          monthlyQuota: limit,
          receivedLeads: received,
          remainingQuota: Math.max(0, limit - received),
        };
      }),
      rotationStates: rotationStates.map((r) => ({
        serviceName: r.service.name,
        serviceCode: r.service.code,
        cursorIndex: r.cursorIndex,
        lastAssignedProviderCode: r.lastAssignedProviderCode,
      })),
      pendingAllocations: pendingLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobileNumber: l.mobileNumber,
        city: l.city,
        serviceName: l.service.name,
        pendingReason: l.pendingReason,
        createdAt: l.createdAt.toISOString(),
      })),
      subscriptions: subscriptions.map((s) => ({
        id: s.id,
        providerId: s.providerId,
        providerName: s.provider.name,
        planName: s.planName,
        amountCents: s.amountCents,
        currency: s.currency,
        status: s.status,
        targetYear: s.targetYear,
        targetMonth: s.targetMonth,
        activatedAt: s.activatedAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
        payments: s.paymentRecords.map((pr) => ({
          id: pr.id,
          externalPaymentId: pr.externalPaymentId,
          status: pr.status,
          failureReason: pr.failureReason,
          paidAt: pr.paidAt?.toISOString() ?? null,
        })),
      })),
      webhookEvents: webhookEvents.map((e) => ({
        id: e.id,
        eventId: e.eventId,
        eventType: e.eventType,
        paymentId: e.paymentId,
        subscriptionId: e.subscriptionId,
        signatureValid: e.signatureValid,
        status: e.status,
        errorMessage: e.errorMessage,
        createdAt: e.createdAt.toISOString(),
      })),
      notificationFailures: notificationFailures.map((f) => ({
        id: f.id,
        leadId: f.leadId,
        customerName: f.lead.customerName,
        serviceName: f.lead.service.name,
        providerName: f.provider?.name ?? "Unknown",
        channel: f.channel,
        errorMessage: f.errorMessage,
        attemptCount: f.attemptCount,
        resolved: f.resolved,
        createdAt: f.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error("GET /api/test-tools/state error:", err);
    return NextResponse.json({ error: "Failed to load test tools state." }, { status: 500 });
  }
}
