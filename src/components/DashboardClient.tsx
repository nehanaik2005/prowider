"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FlaskConical,
  Loader2,
  Power,
  Radio,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";

export interface DashboardPayload {
  period: { year: number; month: number; label: string };
  latestEventId: number;
  summary: {
    totalLeads: number;
    allocatedLeads: number;
    pendingLeads: number;
    totalAssignments: number;
    unresolvedNotificationFailures: number;
    totalCapacity: number;
    totalRemaining: number;
  };
  services: Array<{ id: string; code: string; name: string; description: string }>;
  providers: Array<{
    id: string;
    code: string;
    name: string;
    email: string | null;
    isActive: boolean;
    monthlyQuota: number;
    receivedLeads: number;
    remainingQuota: number;
    eligibleServices: Array<{ id: string; code: string; name: string; isMandatory: boolean }>;
    assignedLeads: Array<{
      assignmentId: string;
      isMandatory: boolean;
      assignedAt: string;
      leadId: string;
      customerName: string;
      mobileNumber: string;
      city: string;
      serviceName: string;
      serviceCode: string;
      description: string;
      submittedAt: string;
    }>;
  }>;
  rotationStates: Array<{
    serviceId: string;
    serviceCode: string;
    serviceName: string;
    cursorIndex: number;
    lastAssignedProviderCode: string | null;
    updatedAt: string;
  }>;
  pendingAllocations: Array<{
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceName: string;
    serviceCode: string;
    description: string;
    pendingReason: string | null;
    createdAt: string;
  }>;
  leads: {
    items: Array<{
      id: string;
      customerName: string;
      mobileNumber: string;
      city: string;
      serviceId: string;
      serviceName: string;
      serviceCode: string;
      description: string;
      status: "ALLOCATED" | "PENDING_ALLOCATION";
      pendingReason: string | null;
      createdAt: string;
      unresolvedFailures: number;
      assignments: Array<{
        id: string;
        providerId: string;
        providerName: string;
        providerCode: string;
        isMandatory: boolean;
      }>;
    }>;
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  recentEvents: Array<{
    id: number;
    type: string;
    summary: string;
    createdAt: string;
  }>;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function DashboardClient({ initialData }: { initialData: DashboardPayload }) {
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [serviceFilter, setServiceFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ALLOCATED" | "PENDING_ALLOCATION">("ALL");
  const [page, setPage] = useState(1);
  const [loadingTable, setLoadingTable] = useState(false);
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [retryingPending, setRetryingPending] = useState(false);
  const [sseState, setSseState] = useState<"connecting" | "live" | "polling">("connecting");
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(new Date().toLocaleTimeString());
  const [actionBanner, setActionBanner] = useState<{ type: "ok" | "error"; text: string } | null>(
    null
  );

  const queryRef = useRef({ search: "", serviceFilter: "ALL", statusFilter: "ALL", page: 1 });
  useEffect(() => {
    queryRef.current = { search: debouncedSearch, serviceFilter, statusFilter, page };
  }, [debouncedSearch, serviceFilter, statusFilter, page]);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const fetchDashboard = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoadingTable(true);
      const q = queryRef.current;
      try {
        const params = new URLSearchParams({
          search: q.search,
          serviceId: q.serviceFilter,
          status: q.statusFilter,
          page: String(q.page),
          pageSize: "10",
        });
        const res = await fetch(`/api/dashboard?${params.toString()}`, { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as DashboardPayload;
        setData(json);
        setLastSyncedAt(new Date().toLocaleTimeString());
      } finally {
        if (!opts?.silent) setLoadingTable(false);
      }
    },
    []
  );

  // Refetch when filters or pagination change
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    fetchDashboard();
  }, [debouncedSearch, serviceFilter, statusFilter, page, fetchDashboard]);

  // Real-time SSE stream with automatic polling fallback
  useEffect(() => {
    let es: EventSource | null = null;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;

    const startFallbackPolling = () => {
      if (fallbackTimer) return;
      setSseState("polling");
      fallbackTimer = setInterval(() => {
        fetchDashboard({ silent: true });
      }, 5000);
    };

    try {
      es = new EventSource(`/api/events?sinceId=${data.latestEventId}`);

      es.addEventListener("connected", () => {
        setSseState("live");
        if (fallbackTimer) {
          clearInterval(fallbackTimer);
          fallbackTimer = null;
        }
      });

      es.addEventListener("update", () => {
        setSseState("live");
        fetchDashboard({ silent: true });
      });

      es.onerror = () => {
        startFallbackPolling();
      };
    } catch {
      startFallbackPolling();
    }

    return () => {
      if (es) es.close();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchDashboard]);

  async function handleToggleProvider(providerId: string, currentActive: boolean) {
    setTogglingId(providerId);
    setActionBanner(null);
    try {
      const res = await fetch(`/api/providers/${providerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !currentActive }),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionBanner({ type: "error", text: json.error ?? "Failed to update provider status." });
        return;
      }
      setActionBanner({
        type: "ok",
        text: `${json.provider.name} is now ${json.provider.isActive ? "ACTIVE" : "INACTIVE"}.`,
      });
      await fetchDashboard({ silent: true });
    } finally {
      setTogglingId(null);
    }
  }

  async function handleRetryPending() {
    setRetryingPending(true);
    setActionBanner(null);
    try {
      const res = await fetch("/api/test-tools/retry-allocations", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setActionBanner({ type: "error", text: json.error ?? "Retry failed." });
        return;
      }
      setActionBanner({
        type: "ok",
        text: `Retried ${json.attempted} pending lead(s): ${json.allocated} allocated, ${json.stillPending} still pending.`,
      });
      await fetchDashboard({ silent: true });
    } finally {
      setRetryingPending(false);
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Admin Dashboard</h1>
          <p className="text-sm text-slate-600 mt-1">
            Billing period <span className="font-semibold text-slate-900">{data.period.label}</span>{" "}
            · Live database metrics for all 8 providers and incoming leads.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              sseState === "live"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-amber-200 bg-amber-50 text-amber-700"
            }`}
          >
            <Radio className={`h-3.5 w-3.5 ${sseState === "live" ? "animate-pulse" : ""}`} />
            {sseState === "live"
              ? "SSE Live"
              : sseState === "polling"
              ? "Auto-Polling"
              : "Connecting..."}
          </div>
          <span className="text-xs text-slate-500 tabular-nums">Synced {lastSyncedAt}</span>
          <button
            type="button"
            onClick={() => fetchDashboard()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <Link
            href="/test-tools"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Test Tools
          </Link>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between ${
            actionBanner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <span>{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-xs underline ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard label="Total Leads" value={data.summary.totalLeads} />
        <KpiCard label="Allocated Leads" value={data.summary.allocatedLeads} accent="emerald" />
        <KpiCard
          label="Pending Allocation"
          value={data.summary.pendingLeads}
          accent={data.summary.pendingLeads > 0 ? "amber" : "slate"}
        />
        <KpiCard
          label="Remaining Quota"
          value={`${data.summary.totalRemaining}/${data.summary.totalCapacity}`}
          accent="brand"
        />
        <KpiCard
          label="Notification Alerts"
          value={data.summary.unresolvedNotificationFailures}
          accent={data.summary.unresolvedNotificationFailures > 0 ? "rose" : "slate"}
        />
      </div>

      {/* Rotation State Strip */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Persistent Round-Robin Rotation State
          </h2>
          <span className="text-xs text-slate-500">Stored in PostgreSQL</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {data.rotationStates.map((r) => (
            <div
              key={r.serviceId}
              className="rounded-lg border border-slate-100 bg-slate-50 px-4 py-3 flex items-center justify-between text-sm"
            >
              <div>
                <div className="font-semibold text-slate-900">{r.serviceName}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Last optional: {r.lastAssignedProviderCode ?? "None yet"}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Next Cursor</div>
                <div className="font-mono font-bold text-brand-700 tabular-nums">
                  {r.cursorIndex}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Pending Allocations */}
      {data.pendingAllocations.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50/70 p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              <div>
                <h2 className="text-base font-bold text-amber-950">
                  Pending Allocation ({data.pendingAllocations.length})
                </h2>
                <p className="text-xs text-amber-800">
                  Zero partial assignments were made. Resolve provider status/quota and retry.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRetryPending}
              disabled={retryingPending}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {retryingPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Retry Pending Allocations
            </button>
          </div>
          <div className="space-y-2.5">
            {data.pendingAllocations.map((lead) => (
              <div
                key={lead.id}
                className="rounded-lg border border-amber-200 bg-white px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2 text-sm"
              >
                <div>
                  <div className="font-semibold text-slate-900">
                    {lead.customerName}{" "}
                    <span className="font-normal text-slate-500">
                      · {lead.mobileNumber} · {lead.city}
                    </span>
                  </div>
                  <div className="text-xs text-amber-800 mt-1">
                    <span className="font-semibold">{lead.serviceName}:</span>{" "}
                    {lead.pendingReason ?? "Awaiting eligible providers."}
                  </div>
                </div>
                <div className="text-xs text-slate-500 whitespace-nowrap">
                  {formatDate(lead.createdAt)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Provider Quota Overview */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-slate-600" />
            <h2 className="text-xl font-bold text-slate-900">
              Providers &amp; Monthly Quotas ({data.providers.length})
            </h2>
          </div>
          <p className="text-xs text-slate-500 hidden sm:block">
            Click a provider card to inspect its assigned leads
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.providers.map((provider) => {
            const pct = Math.min(
              100,
              provider.monthlyQuota > 0
                ? Math.round((provider.receivedLeads / provider.monthlyQuota) * 100)
                : 0
            );
            const exhausted = provider.remainingQuota === 0;
            const expanded = expandedProviderId === provider.id;

            return (
              <div
                key={provider.id}
                className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
              >
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-base font-bold text-slate-900">{provider.name}</h3>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            provider.isActive
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-slate-100 text-slate-600 border border-slate-300"
                          }`}
                        >
                          {provider.isActive ? "Active" : "Inactive"}
                        </span>
                        {exhausted && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                            Quota Full
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {provider.eligibleServices.map((svc) => (
                          <span
                            key={svc.id}
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                              svc.isMandatory
                                ? "bg-slate-900 text-white border-slate-900"
                                : "bg-brand-50 text-brand-700 border-brand-200"
                            }`}
                          >
                            {svc.name} · {svc.isMandatory ? "Mandatory" : "Optional"}
                          </span>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={togglingId === provider.id}
                      onClick={() => handleToggleProvider(provider.id, provider.isActive)}
                      title={provider.isActive ? "Deactivate provider" : "Activate provider"}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors shrink-0 ${
                        provider.isActive
                          ? "border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-700 hover:bg-rose-50"
                          : "border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                      }`}
                    >
                      {togglingId === provider.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Power className="h-3.5 w-3.5" />
                      )}
                      {provider.isActive ? "Deactivate" : "Activate"}
                    </button>
                  </div>

                  {/* Quota bar */}
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
                      <span className="text-slate-600">
                        Received: <strong className="text-slate-900">{provider.receivedLeads}</strong>{" "}
                        / {provider.monthlyQuota}
                      </span>
                      <span
                        className={`font-semibold ${
                          exhausted ? "text-rose-600" : "text-emerald-700"
                        }`}
                      >
                        {provider.remainingQuota} remaining
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          exhausted
                            ? "bg-rose-500"
                            : pct >= 70
                            ? "bg-amber-500"
                            : "bg-brand-600"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Toggle Assigned Leads */}
                  <button
                    type="button"
                    onClick={() => setExpandedProviderId(expanded ? null : provider.id)}
                    className="mt-4 w-full flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    <span>Assigned Leads ({provider.assignedLeads.length})</span>
                    {expanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {expanded && (
                  <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-4 max-h-80 overflow-y-auto space-y-2.5">
                    {provider.assignedLeads.length === 0 ? (
                      <p className="text-xs text-slate-500">No leads assigned yet.</p>
                    ) : (
                      provider.assignedLeads.map((item) => (
                        <div
                          key={item.assignmentId}
                          className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {item.customerName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-brand-50 text-brand-700 font-medium">
                              {item.serviceName}
                            </span>
                          </div>
                          <div className="text-slate-600">
                            {item.mobileNumber} · {item.city}
                          </div>
                          <p className="text-slate-500 line-clamp-2">{item.description}</p>
                          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                            <span>{item.isMandatory ? "Mandatory match" : "Round-robin match"}</span>
                            <span>{formatDate(item.submittedAt)}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* All Leads Table with Search, Filter, Pagination */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">All Submitted Leads</h2>
            <p className="text-xs text-slate-500">
              Showing {data.leads.items.length} of {data.leads.total} matching lead(s)
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, mobile, city..."
                className="w-full sm:w-64 rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </div>
            <select
              value={serviceFilter}
              onChange={(e) => {
                setServiceFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
            >
              <option value="ALL">All Services</option>
              {data.services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as "ALL" | "ALLOCATED" | "PENDING_ALLOCATION");
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="ALLOCATED">Allocated</option>
              <option value="PENDING_ALLOCATION">Pending Allocation</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Customer</th>
                <th className="px-4 py-3">Service</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3">Assigned Providers</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3">Submitted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingTable ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    <Loader2 className="h-5 w-5 animate-spin inline mr-2" />
                    Loading leads...
                  </td>
                </tr>
              ) : data.leads.items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    No leads match your current filters.
                  </td>
                </tr>
              ) : (
                data.leads.items.map((lead) => (
                  <tr key={lead.id} className="hover:bg-slate-50/70 align-top">
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-900">{lead.customerName}</div>
                      <div className="text-xs text-slate-500 tabular-nums">{lead.mobileNumber}</div>
                      <div className="text-xs text-slate-500">{lead.city}</div>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-brand-50 text-brand-700 text-xs font-medium border border-brand-200">
                        {lead.serviceName}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 max-w-xs">
                      <p className="text-xs text-slate-600 line-clamp-2">{lead.description}</p>
                      {lead.pendingReason && (
                        <p className="text-[11px] text-amber-700 mt-1">{lead.pendingReason}</p>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      {lead.assignments.length === 0 ? (
                        <span className="text-xs text-slate-400">None (0 assigned)</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {lead.assignments.map((a) => (
                            <span
                              key={a.id}
                              className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                                a.isMandatory
                                  ? "bg-slate-900 text-white"
                                  : "bg-slate-100 text-slate-700 border border-slate-200"
                              }`}
                            >
                              {a.providerName}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      {lead.status === "ALLOCATED" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          Allocated
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          <Clock className="h-3 w-3" />
                          Pending
                        </span>
                      )}
                      {lead.unresolvedFailures > 0 && (
                        <div className="text-[11px] text-rose-600 mt-1">
                          {lead.unresolvedFailures} notif. failed
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500 whitespace-nowrap tabular-nums">
                      {formatDate(lead.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Page <strong>{data.leads.page}</strong> of <strong>{data.leads.totalPages}</strong> (
            {data.leads.total} total)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={data.leads.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={data.leads.page >= data.leads.totalPages}
              onClick={() => setPage((p) => Math.min(data.leads.totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium hover:bg-slate-100 disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Live Activity Feed */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Activity className="h-4 w-4 text-brand-600" />
          <h2 className="text-sm font-bold text-slate-900">Recent System Activity</h2>
        </div>
        {data.recentEvents.length === 0 ? (
          <p className="text-xs text-slate-500">
            No events recorded yet. Submit a service request to see live updates appear here.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {data.recentEvents.map((ev) => (
              <li key={ev.id} className="py-2 flex items-center justify-between gap-4">
                <div className="text-slate-700">
                  <span className="font-mono text-[10px] font-semibold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded mr-2">
                    {ev.type}
                  </span>
                  {ev.summary}
                </div>
                <span className="text-slate-400 whitespace-nowrap tabular-nums">
                  {formatDate(ev.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function KpiCard({
  label,
  value,
  accent = "slate",
}: {
  label: string;
  value: number | string;
  accent?: "slate" | "emerald" | "amber" | "brand" | "rose";
}) {
  const valueColors = {
    slate: "text-slate-900",
    emerald: "text-emerald-700",
    amber: "text-amber-700",
    brand: "text-brand-700",
    rose: "text-rose-700",
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${valueColors[accent]}`}>{value}</div>
    </div>
  );
}
