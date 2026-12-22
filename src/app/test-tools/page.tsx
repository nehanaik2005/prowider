import { getAdminSession } from "@/lib/auth";
import { AdminLoginForm } from "@/components/AdminLoginForm";
import { TestToolsClient } from "@/components/TestToolsClient";

export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  const session = await getAdminSession();

  if (!session) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <AdminLoginForm
          redirectTo="/test-tools"
          heading="Admin Test Tools Access"
          subheading="Test tools are restricted to authenticated administrators."
        />
      </div>
    );
  }

  return <TestToolsClient />;
}
