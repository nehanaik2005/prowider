import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentPeriod } from "@/lib/period";
import { recordRealtimeEvent } from "@/lib/distribution";

export const dynamic = "force-dynamic";

const clearSchema = z.object({
  scope: z.enum(["TEST_ONLY", "RESET_ALL"]).default("RESET_ALL"),
  confirmation: z.literal("CLEAR"),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = clearSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Confirmation field must equal 'CLEAR' to prevent accidental data loss." },
      { status: 400 }
    );
  }

  const period = getCurrentPeriod();

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7429001)`;

      if (parsed.data.scope === "TEST_ONLY") {
        // Delete only leads & subscriptions flagged as isTestData, and decrement affected monthly quotas accurately
        const testLeads = await tx.lead.findMany({
          where: { isTestData: true },
          include: { assignments: true },
        });

        const decrementMap = new Map<string, number>();
        for (const lead of testLeads) {
          for (const a of lead.assignments) {
            const key = `${a.providerId}|${lead.year}|${lead.month}`;
            decrementMap.set(key, (decrementMap.get(key) ?? 0) + 1);
          }
        }

        const deletedLeads = await tx.lead.deleteMany({ where: { isTestData: true } });

        for (const [key, dec] of decrementMap.entries()) {
          const [providerId, yStr, mStr] = key.split("|");
          await tx.$executeRaw`
            UPDATE "ProviderMonthlyQuota"
            SET "receivedCount" = GREATEST(0, "receivedCount" - ${dec}), "updatedAt" = NOW()
            WHERE "providerId" = ${providerId}
              AND "year" = ${Number(yStr)}
              AND "month" = ${Number(mStr)}
          `;
        }

        const deletedSubs = await tx.subscription.deleteMany({ where: { isTestData: true } });

        await recordRealtimeEvent(
          tx,
          "TEST_DATA_CLEARED",
          `Cleared ${deletedLeads.count} test lead(s) and ${deletedSubs.count} test subscription(s).`
        );

        return {
          scope: "TEST_ONLY",
          deletedLeads: deletedLeads.count,
          deletedSubscriptions: deletedSubs.count,
        };
      }

      // RESET_ALL: clear transactional records while preserving core 3 services, 8 providers & eligibility rules
      const [delNotif, delAssign, delLeads, delEvents, delSubs] = await Promise.all([
        tx.notificationFailure.deleteMany({}),
        tx.leadAssignment.deleteMany({}),
        tx.lead.deleteMany({}),
        tx.webhookEvent.deleteMany({}),
        tx.subscription.deleteMany({}),
      ]);

      await tx.providerMonthlyQuota.deleteMany({});
      const providers = await tx.provider.findMany();
      for (const p of providers) {
        await tx.provider.update({
          where: { id: p.id },
          data: { isActive: true },
        });
        await tx.providerMonthlyQuota.create({
          data: {
            providerId: p.id,
            year: period.year,
            month: period.month,
            quotaLimit: 10,
            receivedCount: 0,
          },
        });
      }

      await tx.rotationState.updateMany({
        data: { cursorIndex: 0, lastAssignedProviderCode: null },
      });

      await tx.realtimeEvent.deleteMany({});
      await recordRealtimeEvent(
        tx,
        "ENVIRONMENT_RESET",
        "Cleared all leads, webhooks, subscriptions, and reset quotas (10/10) and rotation cursors."
      );

      return {
        scope: "RESET_ALL",
        deletedNotifications: delNotif.count,
        deletedAssignments: delAssign.count,
        deletedLeads: delLeads.count,
        deletedWebhookEvents: delEvents.count,
        deletedSubscriptions: delSubs.count,
      };
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/test-tools/clear error:", err);
    return NextResponse.json({ error: "Failed to clear test data." }, { status: 500 });
  }
}
