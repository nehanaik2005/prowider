import { prisma } from "@/lib/prisma";
import { RequestServiceForm } from "@/components/RequestServiceForm";
import { ShieldCheck } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function RequestServicePage() {
  let services: Array<{ id: string; code: string; name: string; description: string }> = [];
  let dbError = false;

  try {
    services = await prisma.service.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, description: true },
    });
  } catch {
    dbError = true;
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="mb-8">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2.5 py-1 rounded-full mb-3">
          <ShieldCheck className="h-3.5 w-3.5" />
          Automatic 3-Provider Matching
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Request a Service</h1>
        <p className="mt-2 text-sm text-slate-600">
          Submit your enquiry below. Prowider immediately validates your request and assigns it
          to three eligible service providers.
        </p>
      </div>

      {dbError ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          <div className="font-semibold">Database Unavailable</div>
          <p className="mt-1">
            Unable to load services from PostgreSQL. Verify your <code>DATABASE_URL</code> and
            ensure migrations and seed data have been applied.
          </p>
        </div>
      ) : (
        <RequestServiceForm services={services} />
      )}
    </div>
  );
}
