import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { generateLeadsSchema } from "@/lib/validation";
import { submitAndDistributeLead } from "@/lib/distribution";

export const dynamic = "force-dynamic";

const SAMPLE_CITIES = ["Mumbai", "Bengaluru", "Delhi", "Pune", "Hyderabad", "Chennai", "Kolkata", "Jaipur"];
const SAMPLE_NAMES = [
  "Aarav Sharma",
  "Priya Nair",
  "Rohan Verma",
  "Ananya Patel",
  "Vikram Singh",
  "Sneha Kulkarni",
  "Karthik Reddy",
  "Meera Joshi",
  "Arjun Mehta",
  "Divya Iyer",
];

function generateUniqueMobile(seedIndex: number): string {
  // Produces a deterministic-length valid 10-digit mobile number starting with 9
  const rand = crypto.randomInt(100000, 999999);
  const suffix = String((seedIndex % 90) + 10);
  return `9${rand}${suffix}1`.slice(0, 10);
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = generateLeadsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid generation parameters." },
      { status: 400 }
    );
  }

  const { count, serviceCode, simulateNotificationFailure } = parsed.data;

  const services = await prisma.service.findMany({ orderBy: { code: "asc" } });
  const targetServices =
    serviceCode === "ALL" ? services : services.filter((s) => s.code === serviceCode);

  if (targetServices.length === 0) {
    return NextResponse.json({ error: "Target service not found." }, { status: 404 });
  }

  const batchTag = crypto.randomBytes(2).toString("hex").toUpperCase();
  const baseMs = Date.now() % 1000000;

  // Fire all generated leads simultaneously via Promise.allSettled to exercise real concurrency!
  const tasks = Array.from({ length: count }, (_, idx) => {
    const svc = targetServices[idx % targetServices.length];
    const name = `${SAMPLE_NAMES[idx % SAMPLE_NAMES.length]} [T-${batchTag}-${idx + 1}]`;
    const city = SAMPLE_CITIES[idx % SAMPLE_CITIES.length];
    const mobileNumber = `${generateUniqueMobile(idx)}${String((baseMs + idx) % 10)}`.slice(0, 10);
    // Ensure distinct mobile numbers within the same batch
    const uniqueMobile = `9${String((baseMs * 7 + idx * 97 + crypto.randomInt(0, 50)) % 900000000 + 100000000)}`.slice(0, 10);

    return submitAndDistributeLead(
      {
        customerName: name,
        mobileNumber: uniqueMobile || mobileNumber,
        city,
        serviceId: svc.id,
        description: `Automated test enquiry #${idx + 1} (${batchTag}) for ${svc.name}. Verifying concurrent distribution and quota enforcement.`,
      },
      {
        isTestData: true,
        simulateNotificationFailure,
      }
    );
  });

  const startedAt = Date.now();
  const settled = await Promise.allSettled(tasks);
  const durationMs = Date.now() - startedAt;

  let allocated = 0;
  let pending = 0;
  let failed = 0;
  let notificationFailures = 0;
  const results: Array<{
    status: string;
    serviceName?: string;
    assignedProviders?: string[];
    pendingReason?: string | null;
    error?: string;
  }> = [];

  for (const outcome of settled) {
    if (outcome.status === "fulfilled") {
      const r = outcome.value;
      notificationFailures += r.notificationFailures;
      if (r.status === "ALLOCATED") allocated++;
      else pending++;
      results.push({
        status: r.status,
        serviceName: r.service.name,
        assignedProviders: r.assignedProviders.map((p) => p.name),
        pendingReason: r.pendingReason,
      });
    } else {
      failed++;
      results.push({
        status: "ERROR",
        error: outcome.reason instanceof Error ? outcome.reason.message : "Unknown error",
      });
    }
  }

  return NextResponse.json({
    batchTag,
    requested: count,
    durationMs,
    allocated,
    pending,
    failed,
    notificationFailures,
    results,
  });
}
