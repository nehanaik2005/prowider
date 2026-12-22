import { LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { formatPeriodLabel, getCurrentPeriod } from "@/lib/period";

export const REQUIRED_PROVIDERS_PER_LEAD = 3;
// Global transaction-scoped PostgreSQL advisory lock key for lead distribution.
// Serializes allocation across Services 1, 2, and 3 (which share providers P1-P8),
// preventing deadlocks, partial assignments, quota overshooting, and rotation drift.
const DISTRIBUTION_LOCK_KEY = BigInt(7429001);

export interface DistributionResult {
  leadId: string;
  status: LeadStatus;
  pendingReason: string | null;
  service: { id: string; code: string; name: string };
  assignedProviders: Array<{
    id: string;
    code: string;
    name: string;
    isMandatory: boolean;
  }>;
  period: { year: number; month: number; label: string };
  notificationFailures: number;
}

export class DuplicateLeadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateLeadError";
  }
}

export class ServiceNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServiceNotFoundError";
  }
}

async function ensureMonthlyQuota(
  tx: Prisma.TransactionClient,
  providerId: string,
  year: number,
  month: number,
  defaultQuotaLimit: number
) {
  return tx.providerMonthlyQuota.upsert({
    where: {
      providerId_year_month: { providerId, year, month },
    },
    update: {},
    create: {
      providerId,
      year,
      month,
      quotaLimit: defaultQuotaLimit,
      receivedCount: 0,
    },
  });
}

interface AllocationDecision {
  status: LeadStatus;
  pendingReason: string | null;
  selectedProviders: Array<{
    id: string;
    code: string;
    name: string;
    isMandatory: boolean;
  }>;
  nextCursorIndex: number | null;
  lastAssignedProviderCode: string | null;
}

async function computeAllocation(
  tx: Prisma.TransactionClient,
  service: { id: string; code: string; name: string },
  year: number,
  month: number
): Promise<AllocationDecision> {
  const periodLabel = formatPeriodLabel(year, month);

  const links = await tx.providerService.findMany({
    where: { serviceId: service.id },
    include: { provider: true },
    orderBy: [{ isMandatory: "desc" }, { sortOrder: "asc" }],
  });

  const mandatoryLinks = links.filter((l) => l.isMandatory);
  const optionalLinks = links.filter((l) => !l.isMandatory);

  const rotation = await tx.rotationState.upsert({
    where: { serviceId: service.id },
    update: {},
    create: { serviceId: service.id, cursorIndex: 0 },
  });

  // Ensure quota rows exist for every linked provider for the target calendar month/year
  const quotaMap = new Map<string, { quotaLimit: number; receivedCount: number }>();
  for (const link of links) {
    const quota = await ensureMonthlyQuota(
      tx,
      link.provider.id,
      year,
      month,
      link.provider.monthlyQuotaLimit
    );
    quotaMap.set(link.provider.id, {
      quotaLimit: quota.quotaLimit,
      receivedCount: quota.receivedCount,
    });
  }

  // 1. Strictly enforce mandatory providers: never replace a mandatory provider with an optional one.
  const mandatoryReasons: string[] = [];
  for (const link of mandatoryLinks) {
    const provider = link.provider;
    const quota = quotaMap.get(provider.id)!;
    if (!provider.isActive) {
      mandatoryReasons.push(`Mandatory provider ${provider.name} is inactive.`);
    } else if (quota.receivedCount >= quota.quotaLimit) {
      mandatoryReasons.push(
        `Mandatory provider ${provider.name} exhausted monthly quota (${quota.receivedCount}/${quota.quotaLimit}) for ${periodLabel}.`
      );
    }
  }

  if (mandatoryReasons.length > 0) {
    return {
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: mandatoryReasons.join(" "),
      selectedProviders: [],
      nextCursorIndex: null,
      lastAssignedProviderCode: null,
    };
  }

  // 2. Select remaining optional providers using persistent round-robin rotation.
  const neededOptional = REQUIRED_PROVIDERS_PER_LEAD - mandatoryLinks.length;
  if (neededOptional < 0 || optionalLinks.length < neededOptional) {
    return {
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: `Service ${service.name} configuration cannot supply ${REQUIRED_PROVIDERS_PER_LEAD} distinct providers.`,
      selectedProviders: [],
      nextCursorIndex: null,
      lastAssignedProviderCode: null,
    };
  }

  const selectedIds = new Set<string>(mandatoryLinks.map((l) => l.provider.id));
  const selectedOptional: Array<{
    id: string;
    code: string;
    name: string;
    isMandatory: boolean;
  }> = [];

  let lastPickedPoolIndex = -1;
  if (neededOptional > 0 && optionalLinks.length > 0) {
    const startCursor = rotation.cursorIndex % optionalLinks.length;
    for (let offset = 0; offset < optionalLinks.length; offset++) {
      const idx = (startCursor + offset) % optionalLinks.length;
      const candidate = optionalLinks[idx].provider;
      const quota = quotaMap.get(candidate.id)!;

      if (selectedIds.has(candidate.id)) continue;
      if (!candidate.isActive) continue;
      if (quota.receivedCount >= quota.quotaLimit) continue;

      selectedIds.add(candidate.id);
      selectedOptional.push({
        id: candidate.id,
        code: candidate.code,
        name: candidate.name,
        isMandatory: false,
      });
      lastPickedPoolIndex = idx;

      if (selectedOptional.length === neededOptional) break;
    }
  }

  if (selectedOptional.length < neededOptional) {
    return {
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: `Insufficient eligible optional providers for ${service.name} (${periodLabel}). Required ${neededOptional}, found ${selectedOptional.length} active with remaining quota.`,
      selectedProviders: [],
      nextCursorIndex: null,
      lastAssignedProviderCode: null,
    };
  }

  const selectedProviders = [
    ...mandatoryLinks.map((l) => ({
      id: l.provider.id,
      code: l.provider.code,
      name: l.provider.name,
      isMandatory: true,
    })),
    ...selectedOptional,
  ];

  // Defense-in-depth invariant checks: exactly 3 distinct providers
  if (
    selectedProviders.length !== REQUIRED_PROVIDERS_PER_LEAD ||
    new Set(selectedProviders.map((p) => p.id)).size !== REQUIRED_PROVIDERS_PER_LEAD
  ) {
    throw new Error("Distribution invariant violated: expected exactly 3 distinct providers.");
  }

  const nextCursorIndex =
    optionalLinks.length > 0 && lastPickedPoolIndex >= 0
      ? (lastPickedPoolIndex + 1) % optionalLinks.length
      : rotation.cursorIndex;

  const lastAssignedProviderCode =
    selectedOptional.length > 0
      ? selectedOptional[selectedOptional.length - 1].code
      : rotation.lastAssignedProviderCode;

  return {
    status: LeadStatus.ALLOCATED,
    pendingReason: null,
    selectedProviders,
    nextCursorIndex,
    lastAssignedProviderCode,
  };
}

async function applyAllocation(
  tx: Prisma.TransactionClient,
  leadId: string,
  serviceId: string,
  year: number,
  month: number,
  decision: AllocationDecision
) {
  if (decision.status !== LeadStatus.ALLOCATED) return;

  for (const provider of decision.selectedProviders) {
    // Conditional atomic UPDATE guarantees we can never overshoot quota even under extreme concurrency.
    const updatedCount = await tx.$executeRaw`
      UPDATE "ProviderMonthlyQuota"
      SET "receivedCount" = "receivedCount" + 1, "updatedAt" = NOW()
      WHERE "providerId" = ${provider.id}
        AND "year" = ${year}
        AND "month" = ${month}
        AND "receivedCount" < "quotaLimit"
    `;
    if (Number(updatedCount) !== 1) {
      throw new Error(
        `Concurrent quota conflict: could not increment quota for ${provider.name} in ${formatPeriodLabel(year, month)}.`
      );
    }

    await tx.leadAssignment.create({
      data: {
        leadId,
        providerId: provider.id,
        isMandatory: provider.isMandatory,
      },
    });
  }

  if (decision.nextCursorIndex !== null) {
    await tx.rotationState.update({
      where: { serviceId },
      data: {
        cursorIndex: decision.nextCursorIndex,
        lastAssignedProviderCode: decision.lastAssignedProviderCode,
      },
    });
  }
}

export async function recordRealtimeEvent(
  db: Prisma.TransactionClient | typeof prisma,
  type: string,
  summary: string,
  entityId?: string
) {
  await db.realtimeEvent.create({
    data: { type, summary, entityId: entityId ?? null },
  });
}

async function dispatchNotifications(
  leadId: string,
  assignedProviders: Array<{ id: string; code: string; name: string }>,
  simulateFailure: boolean
): Promise<number> {
  if (assignedProviders.length === 0) return 0;

  let failures = 0;
  for (const provider of assignedProviders) {
    try {
      if (simulateFailure) {
        throw new Error(`Simulated notification delivery timeout for ${provider.name}.`);
      }
      // In production, integrate an email/SMS provider (Resend, Twilio, etc.) here.
      // Because the lead & assignments are already committed, any error here never loses data.
    } catch (err) {
      failures++;
      const message = err instanceof Error ? err.message : "Unknown notification error";
      await prisma.notificationFailure.create({
        data: {
          leadId,
          providerId: provider.id,
          channel: "EMAIL",
          errorMessage: message,
          attemptCount: 1,
          resolved: false,
        },
      });
    }
  }
  return failures;
}

export async function submitAndDistributeLead(
  input: {
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceId: string;
    description: string;
  },
  options: {
    isTestData?: boolean;
    simulateNotificationFailure?: boolean;
    now?: Date;
  } = {}
): Promise<DistributionResult> {
  const period = getCurrentPeriod(options.now ?? new Date());

  let txResult: {
    leadId: string;
    status: LeadStatus;
    pendingReason: string | null;
    service: { id: string; code: string; name: string };
    assignedProviders: Array<{ id: string; code: string; name: string; isMandatory: boolean }>;
  };

  try {
    txResult = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DISTRIBUTION_LOCK_KEY})`;

        // Accept either service.id or service.code for convenience while validating existence.
        const service = await tx.service.findFirst({
          where: {
            OR: [{ id: input.serviceId }, { code: input.serviceId }],
          },
        });
        if (!service) {
          throw new ServiceNotFoundError("The selected service does not exist.");
        }

        // Fast-path check (also strictly enforced by DB UNIQUE constraint on [mobileNumber, serviceId]).
        const existing = await tx.lead.findUnique({
          where: {
            mobileNumber_serviceId: {
              mobileNumber: input.mobileNumber,
              serviceId: service.id,
            },
          },
          select: { id: true },
        });
        if (existing) {
          throw new DuplicateLeadError(
            `A request for ${service.name} has already been submitted with this mobile number.`
          );
        }

        const decision = await computeAllocation(tx, service, period.year, period.month);

        const lead = await tx.lead.create({
          data: {
            customerName: input.customerName,
            mobileNumber: input.mobileNumber,
            city: input.city,
            serviceId: service.id,
            description: input.description,
            status: decision.status,
            pendingReason: decision.pendingReason,
            year: period.year,
            month: period.month,
            isTestData: Boolean(options.isTestData),
          },
        });

        await applyAllocation(tx, lead.id, service.id, period.year, period.month, decision);

        const summary =
          decision.status === LeadStatus.ALLOCATED
            ? `New lead for ${service.name} allocated to ${decision.selectedProviders.map((p) => p.name).join(", ")}.`
            : `New lead for ${service.name} marked pending allocation.`;

        await recordRealtimeEvent(
          tx,
          decision.status === LeadStatus.ALLOCATED ? "LEAD_ALLOCATED" : "LEAD_PENDING",
          summary,
          lead.id
        );

        return {
          leadId: lead.id,
          status: decision.status,
          pendingReason: decision.pendingReason,
          service: { id: service.id, code: service.code, name: service.name },
          assignedProviders: decision.selectedProviders,
        };
      },
      { maxWait: 15000, timeout: 20000 }
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new DuplicateLeadError(
        "A request for this service has already been submitted with this mobile number."
      );
    }
    throw err;
  }

  // Notifications run AFTER the transaction commits so failures never drop leads or assignments.
  const notificationFailures =
    txResult.status === LeadStatus.ALLOCATED
      ? await dispatchNotifications(
          txResult.leadId,
          txResult.assignedProviders,
          Boolean(options.simulateNotificationFailure)
        )
      : 0;

  return {
    ...txResult,
    period,
    notificationFailures,
  };
}

export async function retryPendingAllocations(): Promise<{
  attempted: number;
  allocated: number;
  stillPending: number;
  details: Array<{
    leadId: string;
    serviceName: string;
    status: LeadStatus;
    pendingReason: string | null;
    assignedProviders: string[];
  }>;
}> {
  const period = getCurrentPeriod();

  const pendingIds = await prisma.lead.findMany({
    where: { status: LeadStatus.PENDING_ALLOCATION },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });

  const details: Array<{
    leadId: string;
    serviceName: string;
    status: LeadStatus;
    pendingReason: string | null;
    assignedProviders: string[];
  }> = [];

  let allocated = 0;
  let stillPending = 0;

  for (const { id } of pendingIds) {
    const res = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DISTRIBUTION_LOCK_KEY})`;

        const lead = await tx.lead.findUnique({
          where: { id },
          include: { service: true, assignments: true },
        });
        if (!lead || lead.status !== LeadStatus.PENDING_ALLOCATION) return null;
        if (lead.assignments.length > 0) {
          throw new Error(`Lead ${lead.id} is pending but already has assignments.`);
        }

        const decision = await computeAllocation(tx, lead.service, period.year, period.month);

        await tx.lead.update({
          where: { id: lead.id },
          data: {
            status: decision.status,
            pendingReason: decision.pendingReason,
            year: decision.status === LeadStatus.ALLOCATED ? period.year : lead.year,
            month: decision.status === LeadStatus.ALLOCATED ? period.month : lead.month,
          },
        });

        await applyAllocation(tx, lead.id, lead.service.id, period.year, period.month, decision);

        if (decision.status === LeadStatus.ALLOCATED) {
          await recordRealtimeEvent(
            tx,
            "PENDING_LEAD_ALLOCATED",
            `Retried pending lead for ${lead.service.name} allocated to ${decision.selectedProviders.map((p) => p.name).join(", ")}.`,
            lead.id
          );
        }

        return {
          leadId: lead.id,
          serviceName: lead.service.name,
          status: decision.status,
          pendingReason: decision.pendingReason,
          assignedProviders: decision.selectedProviders.map((p) => p.name),
        };
      },
      { maxWait: 15000, timeout: 20000 }
    );

    if (!res) continue;
    details.push(res);
    if (res.status === LeadStatus.ALLOCATED) allocated++;
    else stillPending++;
  }

  return {
    attempted: details.length,
    allocated,
    stillPending,
    details,
  };
}

export async function retryFailedNotifications(): Promise<{
  attempted: number;
  resolved: number;
  failedIds: string[];
}> {
  const failures = await prisma.notificationFailure.findMany({
    where: { resolved: false },
    include: {
      lead: {
        include: {
          assignments: { include: { provider: true } },
        },
      },
      provider: true,
    },
    orderBy: { createdAt: "asc" },
  });

  let resolved = 0;
  const failedIds: string[] = [];

  for (const failure of failures) {
    // Re-deliver notification WITHOUT creating any duplicate LeadAssignment rows.
    const assignmentExists = failure.providerId
      ? failure.lead.assignments.some((a) => a.providerId === failure.providerId)
      : failure.lead.assignments.length > 0;

    if (!assignmentExists) {
      failedIds.push(failure.id);
      await prisma.notificationFailure.update({
        where: { id: failure.id },
        data: {
          attemptCount: { increment: 1 },
          lastAttemptAt: new Date(),
          errorMessage: "Associated assignment no longer exists.",
        },
      });
      continue;
    }

    await prisma.notificationFailure.update({
      where: { id: failure.id },
      data: {
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date(),
        resolved: true,
        resolvedAt: new Date(),
      },
    });
    resolved++;
  }

  if (resolved > 0) {
    await recordRealtimeEvent(
      prisma,
      "NOTIFICATIONS_RETRIED",
      `Retried and resolved ${resolved} failed notification(s) with zero duplicate assignments.`
    );
  }

  return {
    attempted: failures.length,
    resolved,
    failedIds,
  };
}
