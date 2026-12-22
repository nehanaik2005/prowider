import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SERVICES = [
  {
    code: "SERVICE_1",
    name: "Service 1",
    description: "Assigned to Provider 1 (mandatory) plus 2 rotated from Providers 2, 3, and 4.",
  },
  {
    code: "SERVICE_2",
    name: "Service 2",
    description: "Assigned to Provider 5 (mandatory) plus 2 rotated from Providers 6, 7, and 8.",
  },
  {
    code: "SERVICE_3",
    name: "Service 3",
    description: "Assigned to Providers 1 & 4 (mandatory) plus 1 rotated from Providers 2, 3, 5, 6, 7, and 8.",
  },
];

const PROVIDERS = [
  { code: "PROVIDER_1", name: "Provider 1", email: "provider1@prowider.local", phone: "9000000001" },
  { code: "PROVIDER_2", name: "Provider 2", email: "provider2@prowider.local", phone: "9000000002" },
  { code: "PROVIDER_3", name: "Provider 3", email: "provider3@prowider.local", phone: "9000000003" },
  { code: "PROVIDER_4", name: "Provider 4", email: "provider4@prowider.local", phone: "9000000004" },
  { code: "PROVIDER_5", name: "Provider 5", email: "provider5@prowider.local", phone: "9000000005" },
  { code: "PROVIDER_6", name: "Provider 6", email: "provider6@prowider.local", phone: "9000000006" },
  { code: "PROVIDER_7", name: "Provider 7", email: "provider7@prowider.local", phone: "9000000007" },
  { code: "PROVIDER_8", name: "Provider 8", email: "provider8@prowider.local", phone: "9000000008" },
];

// Explicit eligibility & mandatory rules with deterministic round-robin sortOrder
const ELIGIBILITY: Array<{
  serviceCode: string;
  providerCode: string;
  isMandatory: boolean;
  sortOrder: number;
}> = [
  // Service 1: P1 mandatory; P2, P3, P4 optional
  { serviceCode: "SERVICE_1", providerCode: "PROVIDER_1", isMandatory: true, sortOrder: 0 },
  { serviceCode: "SERVICE_1", providerCode: "PROVIDER_2", isMandatory: false, sortOrder: 1 },
  { serviceCode: "SERVICE_1", providerCode: "PROVIDER_3", isMandatory: false, sortOrder: 2 },
  { serviceCode: "SERVICE_1", providerCode: "PROVIDER_4", isMandatory: false, sortOrder: 3 },

  // Service 2: P5 mandatory; P6, P7, P8 optional
  { serviceCode: "SERVICE_2", providerCode: "PROVIDER_5", isMandatory: true, sortOrder: 0 },
  { serviceCode: "SERVICE_2", providerCode: "PROVIDER_6", isMandatory: false, sortOrder: 1 },
  { serviceCode: "SERVICE_2", providerCode: "PROVIDER_7", isMandatory: false, sortOrder: 2 },
  { serviceCode: "SERVICE_2", providerCode: "PROVIDER_8", isMandatory: false, sortOrder: 3 },

  // Service 3: P1 & P4 mandatory; P2, P3, P5, P6, P7, P8 optional
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_1", isMandatory: true, sortOrder: 0 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_4", isMandatory: true, sortOrder: 1 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_2", isMandatory: false, sortOrder: 2 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_3", isMandatory: false, sortOrder: 3 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_5", isMandatory: false, sortOrder: 4 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_6", isMandatory: false, sortOrder: 5 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_7", isMandatory: false, sortOrder: 6 },
  { serviceCode: "SERVICE_3", providerCode: "PROVIDER_8", isMandatory: false, sortOrder: 7 },
];

async function main() {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  console.log(`Seeding Prowider database for period ${currentYear}-${String(currentMonth).padStart(2, "0")}...`);

  const serviceMap = new Map<string, string>();
  for (const svc of SERVICES) {
    const record = await prisma.service.upsert({
      where: { code: svc.code },
      update: { name: svc.name, description: svc.description },
      create: svc,
    });
    serviceMap.set(svc.code, record.id);

    await prisma.rotationState.upsert({
      where: { serviceId: record.id },
      update: {},
      create: { serviceId: record.id, cursorIndex: 0 },
    });
  }

  const providerMap = new Map<string, string>();
  for (const p of PROVIDERS) {
    const record = await prisma.provider.upsert({
      where: { code: p.code },
      update: { name: p.name, email: p.email, phone: p.phone, monthlyQuotaLimit: 10 },
      create: {
        code: p.code,
        name: p.name,
        email: p.email,
        phone: p.phone,
        isActive: true,
        monthlyQuotaLimit: 10,
      },
    });
    providerMap.set(p.code, record.id);

    await prisma.providerMonthlyQuota.upsert({
      where: {
        providerId_year_month: {
          providerId: record.id,
          year: currentYear,
          month: currentMonth,
        },
      },
      update: {},
      create: {
        providerId: record.id,
        year: currentYear,
        month: currentMonth,
        quotaLimit: 10,
        receivedCount: 0,
      },
    });
  }

  for (const link of ELIGIBILITY) {
    const serviceId = serviceMap.get(link.serviceCode)!;
    const providerId = providerMap.get(link.providerCode)!;
    await prisma.providerService.upsert({
      where: {
        providerId_serviceId: { providerId, serviceId },
      },
      update: {
        isMandatory: link.isMandatory,
        sortOrder: link.sortOrder,
      },
      create: {
        providerId,
        serviceId,
        isMandatory: link.isMandatory,
        sortOrder: link.sortOrder,
      },
    });
  }

  console.log("Seed complete: 3 services, 8 providers, 16 eligibility rules, rotation states, and current month quotas.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
