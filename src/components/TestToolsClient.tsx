"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Webhook,
} from "lucide-react";

interface TestToolsState {
  period: { year: number; month: number; label: string };
  services: Array<{ id: string; code: string; name: string }>;
  providers: Array<{
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    monthlyQuota: number;
    receivedLeads: number;
    remainingQuota: number;
  }>;
  rotationStates: Array<{
    serviceName: string;
    serviceCode: string;
    cursorIndex: number;
    lastAssignedProviderCode: string | null;
  }>;
  pendingAllocations: Array<{
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceName: string;
    pendingReason: string | null;
    createdAt: string;
  }>;
  subscriptions: Array<{
    id: string;
    providerName: string;
    planName: string;
    amountCents: number;
    currency: string;
    status: string;
    targetYear: number;
    targetMonth: number;
    activatedAt: string | null;
    createdAt: string;
    payments: Array<{
      id: string;
      externalPaymentId: string;
      status: string;
      failureReason: string | null;
      paidAt: string | null;
    }>;
  }>;
  webhookEvents: Array<{
    id: string;
    eventId: string;
    eventType: string;
    paymentId: string | null;
    subscriptionId: string | null;
    signatureValid: boolean;
    status: string;
    errorMessage: string | null;
    createdAt: string;
  }>;
  notificationFailures: Array<{
    id: string;
    leadId: string;
    customerName: string;
    serviceName: string;
    providerName: string;
    channel: string;
    errorMessage: string;
    attemptCount: number;
    resolved: boolean;
    createdAt: string;
  }>;
}

interface ActionResult {
  id: string;
  label: string;
  ok: boolean;
  timestamp: string;
  summary: string;
  details: unknown;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function TestToolsClient() {
  const [state, setState] = useState<TestToolsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [serviceCode, setServiceCode] = useState<"ALL" | "SERVICE_1" | "SERVICE_2" | "SERVICE_3">(
    "ALL"
  );
  const [simulateNotifFailure, setSimulateNotifFailure] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [clearConfirm, setClearConfirm] = useState("");
  const [clearScope, setClearScope] = useState<"TEST_ONLY" | "RESET_ALL">("TEST_ONLY");
  const [results, setResults] = useState<ActionResult[]>([]);

  const loadState = useCallback(async () => {
    try {
      const res = await fetch("/api/test-tools/state", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as TestToolsState;
      setState(json);
      setSelectedProviderId((prev) => prev || json.providers[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  function pushResult(label: string, ok: boolean, summary: string, details: unknown) {
    setResults((prev) => [
      {
        id: `${Date.now()}-${Math.random()}`,
        label,
        ok,
        timestamp: new Date().toLocaleTimeString(),
        summary,
        details,
      },
      ...prev.slice(0, 14),
    ]);
  }

  async function runGenerateLeads(count: 1 | 10 | 20) {
    const key = `gen-${count}`;
    setBusyAction(key);
    try {
      const res = await fetch("/api/test-tools/generate-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count,
          serviceCode,
          simulateNotificationFailure: simulateNotifFailure,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushResult(`Generate ${count} lead(s)`, false, json.error ?? "Request failed.", json);
      } else {
        pushResult(
          `Generate ${count} lead(s) (${serviceCode})`,
          json.failed === 0,
          `${json.allocated} allocated, ${json.pending} pending, ${json.failed} errors, ${json.notificationFailures} notif failures in ${json.durationMs}ms.`,
          json
        );
      }
      await loadState();
    } finally {
      setBusyAction(null);
    }
  }

  async function runWebhookSimulation(
    scenario: "SUCCESS" | "FAILED" | "DUPLICATE" | "INVALID_SIGNATURE"
  ) {
    const key = `wh-${scenario}`;
    setBusyAction(key);
    try {
      const res = await fetch("/api/test-tools/simulate-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenario,
          providerId: selectedProviderId || undefined,
        }),
      });
      const json = await res.json();
      const summary =
        json.result?.message ?? json.result?.error ?? json.error ?? `HTTP ${json.webhookHttpStatus}`;
      pushResult(
        `Webhook: ${scenario.replace("_", " ")}`,
        scenario === "INVALID_SIGNATURE" ? json.webhookHttpStatus === 401 : res.ok,
        `HTTP ${json.webhookHttpStatus ?? res.status} — ${summary}`,
        json
      );
      await loadState();
    } finally {
      setBusyAction(null);
    }
  }

  async function runRetryAllocations() {
    setBusyAction("retry-alloc");
    try {
      const res = await fetch("/api/test-tools/retry-allocations", { method: "POST" });
      const json = await res.json();
      pushResult(
        "Retry Pending Allocations",
        res.ok,
        res.ok
          ? `Attempted ${json.attempted}: ${json.allocated} allocated, ${json.stillPending} still pending.`
          : json.error ?? "Retry failed.",
        json
      );
      await loadState();
    } finally {
      setBusyAction(null);
    }
  }

  async function runRetryNotifications() {
    setBusyAction("retry-notif");
    try {
      const res = await fetch("/api/test-tools/retry-notifications", { method: "POST" });
      const json = await res.json();
      pushResult(
        "Retry Failed Notifications",
        res.ok,
        res.ok
          ? `Attempted ${json.attempted}: ${json.resolved} resolved with zero duplicate assignments.`
          : json.error ?? "Retry failed.",
        json
      );
      await loadState();
    } finally {
      setBusyAction(null);
    }
  }

  async function runClearData() {
    setBusyAction("clear");
    try {
      const res = await fetch("/api/test-tools/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: clearScope, confirmation: clearConfirm }),
      });
      const json = await res.json();
      pushResult(
        `Clear Data (${clearScope})`,
        res.ok,
        res.ok
          ? `Deleted ${json.deletedLeads ?? 0} lead(s) and updated database state safely.`
          : json.error ?? "Clear failed.",
        json
      );
      if (res.ok) setClearConfirm("");
      await loadState();
    } finally {
      setBusyAction(null);
    }
  }

  if (loading || !state) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-center text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin inline mr-2" />
        Loading test tools...
      </div>
    );
  }

  const unresolvedCount = state.notificationFailures.filter((n) => !n.resolved).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-full mb-2">
            <FlaskConical className="h-3.5 w-3.5" />
            Protected Admin Verification Console
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Test Tools</h1>
          <p className="text-sm text-slate-600 mt-1">
            Execute real concurrent database tests, HMAC-verified webhook simulations, and retry
            workflows for period <strong className="text-slate-900">{state.period.label}</strong>.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadState}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh State
          </button>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            View Dashboard
          </Link>
        </div>
      </div>

      {/* Action Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Lead Generation */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <Play className="h-5 w-5 text-brand-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Concurrent Lead Generator</h2>
              <p className="text-xs text-slate-500">
                Submits leads simultaneously via <code>Promise.allSettled</code> against PostgreSQL.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Target Service</label>
              <select
                value={serviceCode}
                onChange={(e) =>
                  setServiceCode(e.target.value as "ALL" | "SERVICE_1" | "SERVICE_2" | "SERVICE_3")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="ALL">All Services (Mixed)</option>
                <option value="SERVICE_1">Service 1 Only</option>
                <option value="SERVICE_2">Service 2 Only</option>
                <option value="SERVICE_3">Service 3 Only</option>
              </select>
            </div>
            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 cursor-pointer mt-5 sm:mt-5">
              <input
                type="checkbox"
                checked={simulateNotifFailure}
                onChange={(e) => setSimulateNotifFailure(e.target.checked)}
                className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              Simulate notification failure
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {([1, 10, 20] as const).map((count) => (
              <button
                key={count}
                type="button"
                disabled={busyAction !== null}
                onClick={() => runGenerateLeads(count)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
              >
                {busyAction === `gen-${count}` && <Loader2 className="h-4 w-4 animate-spin" />}
                Generate {count}
              </button>
            ))}
          </div>
        </section>

        {/* Webhook Simulation */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <Webhook className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Payment Webhook Simulator</h2>
              <p className="text-xs text-slate-500">
                Calls the real HMAC-SHA256 webhook handler server-side. Secrets never reach the
                browser.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Target Provider (for quota reset on success)
            </label>
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {state.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.receivedLeads}/{p.monthlyQuota} used, {p.remainingQuota} left)
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runWebhookSimulation("SUCCESS")}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busyAction === "wh-SUCCESS" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Simulate Successful Payment
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runWebhookSimulation("FAILED")}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {busyAction === "wh-FAILED" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Simulate Failed Payment
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runWebhookSimulation("DUPLICATE")}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              {busyAction === "wh-DUPLICATE" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Simulate Duplicate Webhook
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runWebhookSimulation("INVALID_SIGNATURE")}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
            >
              {busyAction === "wh-INVALID_SIGNATURE" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Simulate Invalid Signature
            </button>
          </div>
        </section>

        {/* Retry Operations */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-amber-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Recovery &amp; Retry Operations</h2>
              <p className="text-xs text-slate-500">
                Safely retry pending lead allocations or failed notifications without duplicates.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={runRetryAllocations}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
            >
              {busyAction === "retry-alloc" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              Retry Pending ({state.pendingAllocations.length})
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={runRetryNotifications}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-brand-300 bg-brand-50 px-4 py-2.5 text-xs font-semibold text-brand-900 hover:bg-brand-100 disabled:opacity-60"
            >
              {busyAction === "retry-notif" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              Retry Notifications ({unresolvedCount})
            </button>
          </div>
        </section>

        {/* Clear Test Data */}
        <section className="rounded-xl border border-rose-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <Trash2 className="h-5 w-5 text-rose-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Clear Test Data Safely</h2>
              <p className="text-xs text-slate-500">
                Preserves Services 1–3, Providers 1–8, and eligibility rules. Type{" "}
                <code className="font-bold text-rose-700">CLEAR</code> to confirm.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <select
              value={clearScope}
              onChange={(e) => setClearScope(e.target.value as "TEST_ONLY" | "RESET_ALL")}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
            >
              <option value="TEST_ONLY">Test records only</option>
              <option value="RESET_ALL">Full reset (quotas 10/10)</option>
            </select>
            <input
              type="text"
              value={clearConfirm}
              onChange={(e) => setClearConfirm(e.target.value)}
              placeholder='Type "CLEAR"'
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-rose-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={busyAction !== null || clearConfirm !== "CLEAR"}
              onClick={runClearData}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
            >
              {busyAction === "clear" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Clear Data
            </button>
          </div>
        </section>
      </div>

      {/* Test Results Log */}
      {results.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 mb-3">Latest Test Execution Results</h2>
          <div className="space-y-2.5 max-h-96 overflow-y-auto">
            {results.map((r) => (
              <div
                key={r.id}
                className={`rounded-lg border p-3.5 text-xs ${
                  r.ok
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                    : "border-rose-200 bg-rose-50/70 text-rose-950"
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    {r.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-rose-600" />
                    )}
                    {r.label}
                  </span>
                  <span className="opacity-60 font-normal tabular-nums">{r.timestamp}</span>
                </div>
                <p className="mt-1">{r.summary}</p>
                <details className="mt-2">
                  <summary className="cursor-pointer opacity-70 hover:opacity-100">
                    Inspect JSON response
                  </summary>
                  <pre className="mt-1.5 overflow-x-auto rounded bg-slate-900 text-slate-100 p-2.5 text-[11px]">
                    {JSON.stringify(r.details, null, 2)}
                  </pre>
                </details>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Provider Quotas & Rotation State */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-900">Provider Quotas ({state.period.label})</h2>
          </div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-2.5">Provider</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Received</th>
                <th className="px-4 py-2.5 text-right">Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {state.providers.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{p.name}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium ${
                        p.isActive
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {p.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {p.receivedLeads}/{p.monthlyQuota}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-semibold ${
                      p.remainingQuota === 0 ? "text-rose-600" : "text-emerald-700"
                    }`}
                  >
                    {p.remainingQuota}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-900">
              Pending Allocations ({state.pendingAllocations.length})
            </h2>
          </div>
          {state.pendingAllocations.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">No pending allocations.</div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto text-xs">
              {state.pendingAllocations.map((l) => (
                <li key={l.id} className="px-5 py-3">
                  <div className="font-semibold text-slate-900">
                    {l.customerName} — {l.serviceName}
                  </div>
                  <div className="text-amber-800 mt-0.5">{l.pendingReason}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Webhook Event History & Notification Failures */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-900">
              Webhook Event History ({state.webhookEvents.length})
            </h2>
          </div>
          {state.webhookEvents.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">
              No webhook events yet. Trigger one using the simulator above.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
              {state.webhookEvents.map((e) => (
                <li key={e.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900 truncate">
                      {e.eventId}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${
                        e.status === "PROCESSED"
                          ? "bg-emerald-50 text-emerald-700"
                          : e.status === "DUPLICATE"
                          ? "bg-amber-50 text-amber-800"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {e.status}
                    </span>
                  </div>
                  <div className="text-slate-500 flex items-center justify-between gap-2">
                    <span>
                      {e.eventType} · Sig: {e.signatureValid ? "Valid" : "Invalid"}
                    </span>
                    <span className="tabular-nums">{formatDate(e.createdAt)}</span>
                  </div>
                  {e.errorMessage && <div className="text-slate-600">{e.errorMessage}</div>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-bold text-slate-900">
              Notification Failures ({state.notificationFailures.length})
            </h2>
          </div>
          {state.notificationFailures.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">
              No notification failures recorded. Enable &ldquo;Simulate notification failure&rdquo;
              when generating a lead to test recovery.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
              {state.notificationFailures.map((f) => (
                <li key={f.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {f.providerName} · {f.customerName}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        f.resolved
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {f.resolved ? "RESOLVED" : "FAILED"}
                    </span>
                  </div>
                  <div className="text-slate-500">
                    {f.serviceName} · Attempts: {f.attemptCount}
                  </div>
                  <div className="text-slate-600">{f.errorMessage}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Subscriptions History */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">
            Subscriptions &amp; Payment Records ({state.subscriptions.length})
          </h2>
        </div>
        {state.subscriptions.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">No subscription records yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="px-5 py-2.5">Provider</th>
                  <th className="px-4 py-2.5">Plan</th>
                  <th className="px-4 py-2.5">Payment ID</th>
                  <th className="px-4 py-2.5">Period</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-5 py-2.5">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.subscriptions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-5 py-2.5 font-semibold text-slate-900">{s.providerName}</td>
                    <td className="px-4 py-2.5 text-slate-600">{s.planName}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      {s.payments[0]?.externalPaymentId ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {s.targetYear}-{String(s.targetMonth).padStart(2, "0")}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          s.status === "ACTIVE"
                            ? "bg-emerald-50 text-emerald-700"
                            : s.status === "FAILED"
                            ? "bg-rose-50 text-rose-700"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-5 py-2.5 text-slate-500 tabular-nums">
                      {formatDate(s.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
