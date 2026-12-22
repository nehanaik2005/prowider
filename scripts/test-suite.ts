import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "";

const prisma = new PrismaClient();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function sign(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

function extractCookie(res: Response): string {
  const header = res.headers.get("set-cookie");
  assert(header, "Expected Set-Cookie header on login");
  return header.split(";")[0];
}

async function resetDb(adminCookie: string) {
  const res = await fetch(`${BASE_URL}/api/test-tools/clear`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ scope: "RESET_ALL", confirmation: "CLEAR" }),
  });
  assert(res.status === 200, `Reset DB failed with ${res.status}`);
}

async function main() {
  console.log("=== Prowider End-to-End Test Suite ===");
  assert(ADMIN_EMAIL && ADMIN_PASSWORD && WEBHOOK_SECRET, "Missing required env vars for test suite.");

  // 1. Verify protected routes reject unauthenticated access
  console.log("\n[1] Checking admin route protection...");
  const unauthDash = await fetch(`${BASE_URL}/api/dashboard`);
  assert(unauthDash.status === 401, `Expected 401 on unauth /api/dashboard, got ${unauthDash.status}`);
  const unauthSub = await fetch(`${BASE_URL}/api/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId: "PROVIDER_1" }),
  });
  assert(unauthSub.status === 401, `Expected 401 on unauth /api/subscribe, got ${unauthSub.status}`);
  const unauthTools = await fetch(`${BASE_URL}/api/test-tools/state`);
  assert(unauthTools.status === 401, `Expected 401 on unauth /api/test-tools/state, got ${unauthTools.status}`);
  const unauthSse = await fetch(`${BASE_URL}/api/events`);
  assert(unauthSse.status === 401, `Expected 401 on unauth /api/events, got ${unauthSse.status}`);
  console.log("  PASS: All admin API routes return 401 without session cookie.");

  // 2. Authenticate as admin
  console.log("\n[2] Signing in as admin...");
  const badLogin = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: "wrong-password" }),
  });
  assert(badLogin.status === 401, `Expected 401 for wrong password, got ${badLogin.status}`);

  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert(loginRes.status === 200, `Admin login failed with ${loginRes.status}`);
  const adminCookie = extractCookie(loginRes);
  console.log("  PASS: Admin authentication succeeded; wrong password rejected.");

  await resetDb(adminCookie);

  // 3. Load services from public endpoint
  const svcRes = await fetch(`${BASE_URL}/api/services`);
  assert(svcRes.status === 200, "GET /api/services failed");
  const { services } = (await svcRes.json()) as {
    services: Array<{ id: string; code: string; name: string }>;
  };
  assert(services.length === 3, `Expected 3 services, got ${services.length}`);
  const s1 = services.find((s) => s.code === "SERVICE_1")!;
  const s2 = services.find((s) => s.code === "SERVICE_2")!;
  const s3 = services.find((s) => s.code === "SERVICE_3")!;

  // 4. Form validation & duplicate mobile enforcement (including simultaneous identical requests!)
  console.log("\n[3] Testing validation & concurrent duplicate prevention...");
  const invalidRes = await fetch(`${BASE_URL}/api/leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customerName: "A", mobileNumber: "123", city: "X", serviceId: "", description: "short" }),
  });
  assert(invalidRes.status === 400, `Expected 400 on invalid lead, got ${invalidRes.status}`);

  const dupPayload = {
    customerName: "Duplicate Test User",
    mobileNumber: "9876500001",
    city: "Mumbai",
    serviceId: s1.id,
    description: "Testing database-level duplicate prevention under concurrent requests.",
  };
  const simultaneousDups = await Promise.all(
    Array.from({ length: 5 }, () =>
      fetch(`${BASE_URL}/api/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dupPayload),
      })
    )
  );
  const dupStatuses = simultaneousDups.map((r) => r.status);
  assert(
    dupStatuses.filter((s) => s === 201).length === 1,
    `Expected exactly 1 HTTP 201 for 5 simultaneous duplicate leads, got ${dupStatuses.join(",")}`
  );
  assert(
    dupStatuses.filter((s) => s === 409).length === 4,
    `Expected 4 HTTP 409 for simultaneous duplicate leads, got ${dupStatuses.join(",")}`
  );

  // Same mobile number for a DIFFERENT service must succeed!
  const diffServiceRes = await fetch(`${BASE_URL}/api/leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...dupPayload, serviceId: s2.id }),
  });
  assert(diffServiceRes.status === 201, `Same mobile for different service should succeed, got ${diffServiceRes.status}`);
  console.log("  PASS: 5 simultaneous duplicate submissions -> 1x 201, 4x 409; different service allowed.");

  // 5. Verify fair round-robin rotation & mandatory providers across Services 1, 2, 3
  console.log("\n[4] Testing exact mandatory & round-robin rotation rules...");
  await resetDb(adminCookie);

  // Submit 3 Service 1 leads sequentially -> P1 mandatory; optional pairs should cycle fairly across P2, P3, P4
  for (let i = 1; i <= 3; i++) {
    const r = await fetch(`${BASE_URL}/api/leads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerName: `S1 Customer ${i}`,
        mobileNumber: `910000000${i}`,
        city: "Pune",
        serviceId: s1.id,
        description: `Service 1 round-robin check lead #${i}`,
      }),
    });
    assert(r.status === 201, `S1 lead ${i} failed`);
  }
  const s1Leads = await prisma.lead.findMany({
    where: { serviceId: s1.id },
    include: { assignments: { include: { provider: true } } },
    orderBy: { createdAt: "asc" },
  });
  const s1OptCounts = new Map<string, number>();
  for (const lead of s1Leads) {
    const codes = lead.assignments.map((a) => a.provider.code);
    assert(codes.length === 3, `Expected 3 assignments for S1 lead, got ${codes.length}`);
    assert(new Set(codes).size === 3, "Duplicate provider assignment detected!");
    assert(codes.includes("PROVIDER_1"), "PROVIDER_1 must be mandatory for Service 1!");
    for (const c of codes) {
      if (c !== "PROVIDER_1") {
        assert(["PROVIDER_2", "PROVIDER_3", "PROVIDER_4"].includes(c), `Unexpected provider ${c} for S1`);
        s1OptCounts.set(c, (s1OptCounts.get(c) ?? 0) + 1);
      }
    }
  }
  assert(
    s1OptCounts.get("PROVIDER_2") === 2 &&
      s1OptCounts.get("PROVIDER_3") === 2 &&
      s1OptCounts.get("PROVIDER_4") === 2,
    `Expected perfectly fair 2/2/2 distribution across P2/P3/P4 for 3 S1 leads, got ${JSON.stringify(Object.fromEntries(s1OptCounts))}`
  );
  console.log("  PASS: Service 1 mandatory (P1) + fair 2/2/2 optional rotation across P2, P3, P4.");

  // Submit 6 Service 3 leads -> P1 & P4 mandatory; optional must hit each of P2, P3, P5, P6, P7, P8 exactly once!
  for (let i = 1; i <= 6; i++) {
    const r = await fetch(`${BASE_URL}/api/leads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerName: `S3 Customer ${i}`,
        mobileNumber: `930000000${i}`,
        city: "Delhi",
        serviceId: s3.id,
        description: `Service 3 round-robin check lead #${i}`,
      }),
    });
    assert(r.status === 201, `S3 lead ${i} failed`);
  }
  const s3Leads = await prisma.lead.findMany({
    where: { serviceId: s3.id },
    include: { assignments: { include: { provider: true } } },
  });
  const s3OptionalSeen = new Set<string>();
  for (const lead of s3Leads) {
    const codes = lead.assignments.map((a) => a.provider.code);
    assert(codes.length === 3, `Expected 3 assignments for S3 lead`);
    assert(codes.includes("PROVIDER_1") && codes.includes("PROVIDER_4"), "P1 and P4 must be mandatory for S3!");
    for (const c of codes) {
      if (c !== "PROVIDER_1" && c !== "PROVIDER_4") s3OptionalSeen.add(c);
    }
  }
  const expectedS3Opt = ["PROVIDER_2", "PROVIDER_3", "PROVIDER_5", "PROVIDER_6", "PROVIDER_7", "PROVIDER_8"];
  assert(
    expectedS3Opt.every((c) => s3OptionalSeen.has(c)),
    `Expected all 6 optional providers hit once for S3, saw ${Array.from(s3OptionalSeen).join(",")}`
  );
  console.log("  PASS: Service 3 mandatory (P1 & P4) + fair rotation covering P2, P3, P5, P6, P7, P8.");

  // 6. Test inactive mandatory provider -> PENDING_ALLOCATION with NO partial assignment
  console.log("\n[5] Testing inactive mandatory provider rule...");
  await fetch(`${BASE_URL}/api/providers/PROVIDER_5`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ isActive: false }),
  });
  const pendingRes = await fetch(`${BASE_URL}/api/leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customerName: "Pending Test User",
      mobileNumber: "9500000001",
      city: "Jaipur",
      serviceId: s2.id,
      description: "Should be pending because mandatory Provider 5 is inactive.",
    }),
  });
  assert(pendingRes.status === 201, "Pending lead submission failed");
  const pendingJson = await pendingRes.json();
  assert(pendingJson.lead.status === "PENDING_ALLOCATION", "Expected PENDING_ALLOCATION status");
  assert(pendingJson.lead.assignedCount === 0, "Expected 0 partial assignments");
  const pendingDbLead = await prisma.lead.findUnique({
    where: { id: pendingJson.lead.id },
    include: { assignments: true },
  });
  assert(pendingDbLead!.assignments.length === 0, "DB must have 0 assignments for pending lead");
  assert(pendingDbLead!.pendingReason?.includes("Provider 5"), "Pending reason must mention Provider 5");

  // Re-activate P5 and retry pending allocation
  await fetch(`${BASE_URL}/api/providers/PROVIDER_5`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ isActive: true }),
  });
  const retryRes = await fetch(`${BASE_URL}/api/test-tools/retry-allocations`, {
    method: "POST",
    headers: { Cookie: adminCookie },
  });
  const retryJson = await retryRes.json();
  assert(retryJson.allocated === 1, `Expected 1 retried lead allocated, got ${JSON.stringify(retryJson)}`);
  console.log("  PASS: Inactive mandatory provider produces pending lead (0 partial) and retries cleanly.");

  // 7. 20 simultaneous lead submissions stress test (plus quota ceiling verification!)
  console.log("\n[6] Testing 20 simultaneous lead submissions...");
  await resetDb(adminCookie);
  const serviceCycle = [s1, s2, s3];
  const burstStarted = Date.now();
  const burstResponses = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      fetch(`${BASE_URL}/api/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: `Burst User ${i + 1}`,
          mobileNumber: `980000${String(i + 1).padStart(4, "0")}`,
          city: "Bengaluru",
          serviceId: serviceCycle[i % 3].id,
          description: `Simultaneous concurrency test lead #${i + 1} validating transactions and quotas.`,
        }),
      })
    )
  );
  const burstDuration = Date.now() - burstStarted;
  for (const r of burstResponses) {
    assert(r.status === 201, `Expected 201 in 20-lead burst, got ${r.status}`);
  }

  const allLeads = await prisma.lead.findMany({
    include: { assignments: { include: { provider: true } }, service: true },
  });
  assert(allLeads.length === 20, `Expected 20 leads in DB, got ${allLeads.length}`);

  let allocatedCount = 0;
  let pendingCount = 0;
  for (const l of allLeads) {
    if (l.status === "ALLOCATED") {
      allocatedCount++;
      assert(l.assignments.length === 3, `Lead ${l.id} has ${l.assignments.length} assignments (expected 3)`);
      const codes = l.assignments.map((a) => a.provider.code);
      assert(new Set(codes).size === 3, `Lead ${l.id} has duplicate provider assignments`);
      if (l.service.code === "SERVICE_1") {
        assert(codes.includes("PROVIDER_1"), "S1 missing P1");
        assert(codes.every((c) => ["PROVIDER_1", "PROVIDER_2", "PROVIDER_3", "PROVIDER_4"].includes(c)), "S1 ineligible provider");
      } else if (l.service.code === "SERVICE_2") {
        assert(codes.includes("PROVIDER_5"), "S2 missing P5");
        assert(codes.every((c) => ["PROVIDER_5", "PROVIDER_6", "PROVIDER_7", "PROVIDER_8"].includes(c)), "S2 ineligible provider");
      } else if (l.service.code === "SERVICE_3") {
        assert(codes.includes("PROVIDER_1") && codes.includes("PROVIDER_4"), "S3 missing P1 or P4");
      }
    } else {
      pendingCount++;
      assert(l.assignments.length === 0, `Pending lead ${l.id} must have 0 assignments`);
      assert(Boolean(l.pendingReason), `Pending lead ${l.id} missing reason`);
    }
  }

  const quotas = await prisma.providerMonthlyQuota.findMany({ include: { provider: true } });
  for (const q of quotas) {
    assert(q.receivedCount >= 0 && q.receivedCount <= q.quotaLimit, `Quota overshoot on ${q.provider.name}: ${q.receivedCount}/${q.quotaLimit}`);
    const actualCount = await prisma.leadAssignment.count({ where: { providerId: q.providerId } });
    assert(actualCount === q.receivedCount, `Quota mismatch for ${q.provider.name}: quota=${q.receivedCount} actual=${actualCount}`);
  }
  console.log(
    `  PASS: 20 simultaneous HTTP requests completed in ${burstDuration}ms -> ${allocatedCount} allocated (3 distinct each), ${pendingCount} pending (0 partial), 0 quota overshoots.`
  );

  // 8. Verify payment webhooks (signature check, failed payment, success quota reset, duplicate idempotency)
  console.log("\n[7] Testing payment webhooks (security, failure, success, idempotency)...");
  const p1 = await prisma.provider.findUniqueOrThrow({ where: { code: "PROVIDER_1" } });
  const p1QuotaBefore = await prisma.providerMonthlyQuota.findFirstOrThrow({ where: { providerId: p1.id } });
  assert(p1QuotaBefore.receivedCount > 0, "Expected P1 to have received leads before quota reset test");

  // Create pending subscription
  const subRes = await fetch(`${BASE_URL}/api/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ providerId: p1.id, isTestData: true }),
  });
  assert(subRes.status === 201, "POST /api/subscribe failed");
  const { subscription, payment } = await subRes.json();
  assert(subscription.status === "PENDING", "Subscription must start PENDING");

  // Invalid signature must return 401 and NOT activate
  const invalidWhPayload = JSON.stringify({
    eventId: "evt_bad_sig_001",
    eventType: "payment.succeeded",
    subscriptionId: subscription.id,
    paymentId: payment.externalPaymentId,
  });
  const badSigRes = await fetch(`${BASE_URL}/api/webhook/payment-success`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-signature": "0".repeat(64) },
    body: invalidWhPayload,
  });
  assert(badSigRes.status === 401, `Expected 401 for invalid webhook signature, got ${badSigRes.status}`);

  // Failed payment must NOT activate or reset quota
  const failSubRes = await fetch(`${BASE_URL}/api/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ providerId: p1.id, isTestData: true }),
  });
  const failSubData = await failSubRes.json();
  const failWhBody = JSON.stringify({
    eventId: "evt_fail_001",
    eventType: "payment.failed",
    subscriptionId: failSubData.subscription.id,
    paymentId: failSubData.payment.externalPaymentId,
    failureReason: "Card declined",
  });
  const failWhRes = await fetch(`${BASE_URL}/api/webhook/payment-success`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-signature": sign(failWhBody, WEBHOOK_SECRET) },
    body: failWhBody,
  });
  assert(failWhRes.status === 200, "Failed payment webhook should return 200");
  const p1QuotaAfterFail = await prisma.providerMonthlyQuota.findFirstOrThrow({ where: { providerId: p1.id } });
  assert(p1QuotaAfterFail.receivedCount === p1QuotaBefore.receivedCount, "Failed payment must NOT reset quota!");

  // Successful payment webhook (send 5 times simultaneously to verify concurrency idempotency!)
  const okWhBody = JSON.stringify({
    eventId: "evt_ok_001",
    eventType: "payment.succeeded",
    subscriptionId: subscription.id,
    paymentId: payment.externalPaymentId,
  });
  const okSig = sign(okWhBody, WEBHOOK_SECRET);
  const simultaneousWebhooks = await Promise.all(
    Array.from({ length: 5 }, () =>
      fetch(`${BASE_URL}/api/webhook/payment-success`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-webhook-signature": okSig },
        body: okWhBody,
      }).then((r) => r.json())
    )
  );
  const processedCount = simultaneousWebhooks.filter((w) => w.outcome === "PROCESSED").length;
  const dupCount = simultaneousWebhooks.filter((w) => w.outcome === "DUPLICATE").length;
  assert(processedCount === 1 && dupCount === 4, `Expected 1 PROCESSED + 4 DUPLICATE, got ${processedCount}/${dupCount}`);

  const p1QuotaAfterReset = await prisma.providerMonthlyQuota.findFirstOrThrow({ where: { providerId: p1.id } });
  assert(p1QuotaAfterReset.receivedCount === 0 && p1QuotaAfterReset.quotaLimit === 10, "Successful webhook must reset quota to 10 remaining (0 used)!");

  // Consume 1 lead on P1 (via S1), then replay duplicate webhook -> quota MUST STAY 1 (NOT reset back to 0!)
  await fetch(`${BASE_URL}/api/leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customerName: "Post-Reset Lead",
      mobileNumber: "9911223344",
      city: "Hyderabad",
      serviceId: s1.id,
      description: "Verify duplicate webhook does not reset quota again after new lead.",
    }),
  });
  const p1AfterNewLead = await prisma.providerMonthlyQuota.findFirstOrThrow({ where: { providerId: p1.id } });
  assert(p1AfterNewLead.receivedCount === 1, `Expected P1 receivedCount=1, got ${p1AfterNewLead.receivedCount}`);

  const replayRes = await fetch(`${BASE_URL}/api/webhook/payment-success`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-signature": okSig },
    body: okWhBody,
  });
  const replayJson = await replayRes.json();
  assert(replayJson.outcome === "DUPLICATE" && replayJson.quotaReset === false, "Replay webhook must be DUPLICATE");
  const p1AfterReplay = await prisma.providerMonthlyQuota.findFirstOrThrow({ where: { providerId: p1.id } });
  assert(p1AfterReplay.receivedCount === 1, "Duplicate webhook MUST NOT reset quota again!");
  console.log("  PASS: Invalid sig rejected (401), failed payment preserves quota, 5 simultaneous webhooks -> 1 processed / 4 duplicate, replay never resets quota.");

  // 9. Notification failure preservation & retry without duplicate assignments
  console.log("\n[8] Testing notification failure preservation and retry...");
  const genFailRes = await fetch(`${BASE_URL}/api/test-tools/generate-leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({ count: 1, serviceCode: "SERVICE_1", simulateNotificationFailure: true }),
  });
  const genFailJson = await genFailRes.json();
  assert(genFailJson.allocated === 1 && genFailJson.notificationFailures === 3, "Expected 1 allocated lead with 3 recorded notif failures");

  const assignmentsBeforeRetry = await prisma.leadAssignment.count();
  const retryNotifRes = await fetch(`${BASE_URL}/api/test-tools/retry-notifications`, {
    method: "POST",
    headers: { Cookie: adminCookie },
  });
  const retryNotifJson = await retryNotifRes.json();
  assert(retryNotifJson.resolved === 3, `Expected 3 resolved notifications, got ${retryNotifJson.resolved}`);
  const assignmentsAfterRetry = await prisma.leadAssignment.count();
  assert(assignmentsAfterRetry === assignmentsBeforeRetry, "Notification retry must NEVER create duplicate assignments!");
  console.log("  PASS: Notification failures recorded, lead preserved, retry resolved 3 failures with 0 duplicate assignments.");

  // 10. Clean up to leave a fresh, crisp seeded state for inspection
  await resetDb(adminCookie);

  console.log("\n=== ALL TESTS PASSED ===");
}

main()
  .catch((err) => {
    console.error("\nTEST SUITE FAILED:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
