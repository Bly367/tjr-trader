import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/dashboard/sidebar";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Local/E2E only — blocked on Vercel. Never set E2E_BYPASS_AUTH in hosted prod.
  const bypassAuth =
    process.env.E2E_BYPASS_AUTH === "1" && process.env.VERCEL !== "1";

  if (!bypassAuth) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      redirect("/login");
    }
  }

  return (
    <div className="flex h-screen bg-background">
      <Sidebar />
      <main className="flex-1 overflow-auto">
        <div className="container mx-auto max-w-6xl p-6">
          {children}
        </div>
      </main>
    </div>
  );
}
