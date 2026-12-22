import { getAdminSession } from "@/lib/auth";
import { getDashboardData } from "@/lib/dashboard-data";
import { AdminLoginForm } from "@/components/AdminLoginForm";
import { DashboardClient } from "@/components/DashboardClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await getAdminSession();

  if (!session) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <AdminLoginForm
          redirectTo="/dashboard"
          heading="Admin Dashboard Access"
          subheading="Sign in as an administrator to view providers, monthly quotas, and assigned leads."
        />
      </div>
    );
  }

  const initialData = await getDashboardData({ page: 1, pageSize: 10 });
  return <DashboardClient initialData={initialData} />;
}
