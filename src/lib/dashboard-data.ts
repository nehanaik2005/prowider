import { LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentPeriod } from "@/lib/period";

export interface DashboardQuery {
  search?: string;
  serviceId?: string;
  status?: "ALL" | "ALLOCATED" | "PENDING_ALLOCATION";
  page?: number;
  pageSize?: number;
}

export async function getDashboardData(query: DashboardQuery = {}) {
  const period = getCurrentPeriod();
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(50, Math.max(5, Number(query.pageSize) || 10));
  const search = (query.search ?? "").trim();

  const [services, providers, rotationStates, pendingLeads, unresolvedFailures, recentEvents, stats] =
    await Promise.all([
      prisma.service.findMany({
        orderBy: { code: "asc" },
      }),
      prisma.provider.findMany({
        orderBy: { code: "asc" },
        include: {
          serviceLinks: {
            include: { service: true },
            orderBy: { service: { code: "asc" } },
          },
          monthlyQuotas: {
            where: { year: period.year, month: period.month },
          },
          assignments: {
            orderBy: { assignedAt: "desc" },
            take: 15,
            include: {
              lead: {
                include: { service: true },
              },
            },
          },
        },
      }),
      prisma.rotationState.findMany({
        include: { service: true },
        orderBy: { service: { code: "asc" } },
      }),
      prisma.lead.findMany({
        where: { status: LeadStatus.PENDING_ALLOCATION },
        orderBy: { createdAt: "desc" },
        include: { service: true },
        take: 50,
      }),
      prisma.notificationFailure.count({ where: { resolved: false } }),
      prisma.realtimeEvent.findMany({
        orderBy: { id: "desc" },
        take: 12,
      }),
      Promise.all([
        prisma.lead.count(),
        prisma.lead.count({ where: { status: LeadStatus.ALLOCATED } }),
        prisma.lead.count({ where: { status: LeadStatus.PENDING_ALLOCATION } }),
        prisma.leadAssignment.count(),
      ]),
    ]);

  const leadWhere: Prisma.LeadWhereInput = {};
  if (query.serviceId && query.serviceId !== "ALL") {
    leadWhere.service = {
      OR: [{ id: query.serviceId }, { code: query.serviceId }],
    };
  }
  if (query.status && query.status !== "ALL") {
    leadWhere.status = query.status;
  }
  if (search) {
    leadWhere.OR = [
      { customerName: { contains: search, mode: "insensitive" } },
      { mobileNumber: { contains: search, mode: "insensitive" } },
      { city: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
    ];
  }

  const [totalFilteredLeads, paginatedLeads, latestEvent] = await Promise.all([
    prisma.lead.count({ where: leadWhere }),
    prisma.lead.findMany({
      where: leadWhere,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        service: true,
        assignments: {
          include: { provider: true },
          orderBy: [{ isMandatory: "desc" }, { provider: { code: "asc" } }],
        },
        notificationFailures: {
          where: { resolved: false },
          select: { id: true, errorMessage: true },
        },
      },
    }),
    prisma.realtimeEvent.findFirst({ orderBy: { id: "desc" }, select: { id: true } }),
  ]);

  const formattedProviders = providers.map((p) => {
    const quota = p.monthlyQuotas[0];
    const quotaLimit = quota?.quotaLimit ?? p.monthlyQuotaLimit;
    const receivedCount = quota?.receivedCount ?? 0;
    const remainingQuota = Math.max(0, quotaLimit - receivedCount);
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      email: p.email,
      isActive: p.isActive,
      monthlyQuota: quotaLimit,
      receivedLeads: receivedCount,
      remainingQuota,
      eligibleServices: p.serviceLinks.map((l) => ({
        id: l.service.id,
        code: l.service.code,
        name: l.service.name,
        isMandatory: l.isMandatory,
      })),
      assignedLeads: p.assignments.map((a) => ({
        assignmentId: a.id,
        isMandatory: a.isMandatory,
        assignedAt: a.assignedAt.toISOString(),
        leadId: a.lead.id,
        customerName: a.lead.customerName,
        mobileNumber: a.lead.mobileNumber,
        city: a.lead.city,
        serviceName: a.lead.service.name,
        serviceCode: a.lead.service.code,
        description: a.lead.description,
        submittedAt: a.lead.createdAt.toISOString(),
      })),
    };
  });

  return {
    period,
    latestEventId: latestEvent?.id ?? 0,
    summary: {
      totalLeads: stats[0],
      allocatedLeads: stats[1],
      pendingLeads: stats[2],
      totalAssignments: stats[3],
      unresolvedNotificationFailures: unresolvedFailures,
      totalCapacity: formattedProviders.reduce((acc, p) => acc + p.monthlyQuota, 0),
      totalRemaining: formattedProviders.reduce((acc, p) => acc + p.remainingQuota, 0),
    },
    services: services.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      description: s.description,
    })),
    providers: formattedProviders,
    rotationStates: rotationStates.map((r) => ({
      serviceId: r.serviceId,
      serviceCode: r.service.code,
      serviceName: r.service.name,
      cursorIndex: r.cursorIndex,
      lastAssignedProviderCode: r.lastAssignedProviderCode,
      updatedAt: r.updatedAt.toISOString(),
    })),
    pendingAllocations: pendingLeads.map((l) => ({
      id: l.id,
      customerName: l.customerName,
      mobileNumber: l.mobileNumber,
      city: l.city,
      serviceName: l.service.name,
      serviceCode: l.service.code,
      description: l.description,
      pendingReason: l.pendingReason,
      createdAt: l.createdAt.toISOString(),
    })),
    leads: {
      items: paginatedLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobileNumber: l.mobileNumber,
        city: l.city,
        serviceId: l.serviceId,
        serviceName: l.service.name,
        serviceCode: l.service.code,
        description: l.description,
        status: l.status,
        pendingReason: l.pendingReason,
        createdAt: l.createdAt.toISOString(),
        unresolvedFailures: l.notificationFailures.length,
        assignments: l.assignments.map((a) => ({
          id: a.id,
          providerId: a.providerId,
          providerName: a.provider.name,
          providerCode: a.provider.code,
          isMandatory: a.isMandatory,
        })),
      })),
      page,
      pageSize,
      total: totalFilteredLeads,
      totalPages: Math.max(1, Math.ceil(totalFilteredLeads / pageSize)),
    },
    recentEvents: recentEvents.map((e) => ({
      id: e.id,
      type: e.type,
      summary: e.summary,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}
