import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Lock,
  Radio,
  RefreshCw,
  ShieldCheck,
  Webhook,
} from "lucide-react";

const DISTRIBUTION_RULES = [
  {
    service: "Service 1",
    mandatory: ["Provider 1"],
    optional: "2 rotated from Providers 2, 3, 4",
    total: "3 providers / lead",
  },
  {
    service: "Service 2",
    mandatory: ["Provider 5"],
    optional: "2 rotated from Providers 6, 7, 8",
    total: "3 providers / lead",
  },
  {
    service: "Service 3",
    mandatory: ["Provider 1", "Provider 4"],
    optional: "1 rotated from Providers 2, 3, 5, 6, 7, 8",
    total: "3 providers / lead",
  },
];

const FEATURES = [
  {
    icon: RefreshCw,
    title: "Persistent Round-Robin",
    desc: "Rotation cursors live in PostgreSQL, guaranteeing fair optional provider selection even across server restarts.",
  },
  {
    icon: Lock,
    title: "Concurrency-Safe Transactions",
    desc: "Advisory locks, atomic quota updates, DB CHECK constraints, and unique indexes prevent duplicates and overshooting.",
  },
  {
    icon: Radio,
    title: "Real-Time Dashboard",
    desc: "Server-Sent Events push new leads, quota updates, and pending allocation alerts instantly without manual refresh.",
  },
  {
    icon: Webhook,
    title: "Idempotent Payment Webhooks",
    desc: "HMAC-SHA256 signature validation and database-level event idempotency stop duplicate resets and forged requests.",
  },
  {
    icon: Database,
    title: "Zero Partial Assignments",
    desc: "If a mandatory provider is inactive or hits the 10-lead monthly quota, leads stay pending with an explicit reason.",
  },
  {
    icon: ShieldCheck,
    title: "Protected Admin Surface",
    desc: "Dashboard, test tools, and subscription APIs require signed HttpOnly admin cookies with no secrets in the client.",
  },
];

export default function HomePage() {
  return (
    <div>
      {/* Hero */}
      <section className="border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 mb-6">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Production-Grade Automatic Lead Distribution
            </div>
            <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-tight">
              Every service enquiry routed to{" "}
              <span className="text-brand-600">exactly three</span> eligible providers.
            </h1>
            <p className="mt-5 text-lg text-slate-600 leading-relaxed">
              Prowider captures customer requests, prevents duplicate submissions at the
              database level, enforces mandatory rules and monthly quotas of 10 leads per
              provider, and streams live updates to your admin dashboard.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/request-service"
                className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 transition-colors"
              >
                Request a Service
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
              >
                Open Admin Dashboard
              </Link>
              <Link
                href="/test-tools"
                className="inline-flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                Test Tools
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Distribution Rules */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="max-w-2xl mb-8">
          <h2 className="text-2xl font-bold text-slate-900">Automatic Distribution Rules</h2>
          <p className="mt-2 text-sm text-slate-600">
            Mandatory providers are never replaced by optional providers. Every active provider
            carries a strict monthly quota of <strong>10 leads</strong>.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {DISTRIBUTION_RULES.map((rule) => (
            <div
              key={rule.service}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-slate-900">{rule.service}</h3>
                <span className="text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-full">
                  {rule.total}
                </span>
              </div>
              <div className="space-y-3 text-sm">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Mandatory
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {rule.mandatory.map((p) => (
                      <span
                        key={p}
                        className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-900 text-white text-xs font-medium"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Optional Round-Robin
                  </div>
                  <p className="mt-1 text-slate-700">{rule.optional}</p>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Eligibility overview */}
        <div className="mt-6 rounded-xl border border-slate-200 bg-slate-100/70 px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-slate-700">
          <div>
            <span className="font-semibold text-slate-900">Providers 1–4:</span> Eligible for
            Service 1 &amp; Service 3
          </div>
          <div className="hidden sm:block text-slate-300">|</div>
          <div>
            <span className="font-semibold text-slate-900">Providers 5–8:</span> Eligible for
            Service 2 &amp; Service 3
          </div>
          <div className="hidden sm:block text-slate-300">|</div>
          <div>
            <span className="font-semibold text-slate-900">Monthly Quota:</span> 10 leads each
          </div>
        </div>
      </section>

      {/* Architecture Features */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-8">
        <h2 className="text-2xl font-bold text-slate-900 mb-6">Engineered for Reliability</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                className="rounded-xl border border-slate-200 bg-white p-5 hover:border-slate-300 transition-colors"
              >
                <div className="h-9 w-9 rounded-lg bg-brand-50 text-brand-600 flex items-center justify-center mb-3.5">
                  <Icon className="h-4 w-4" />
                </div>
                <h3 className="text-base font-semibold text-slate-900">{f.title}</h3>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{f.desc}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
