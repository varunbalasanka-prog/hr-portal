import { StaffPage } from "@/components/staff-page";
import { NoPrint } from "@/components/print-gate";
import { requireProfile } from "@/lib/auth";
import { isAdminRole } from "@/lib/types";
import type { ReportSource } from "@/lib/reports";
import { mailerReady } from "@/lib/mailer";
import { ReportsView, type EmailStatus } from "./reports";

export const dynamic = "force-dynamic";

/** Every role gets its own reports (varun, 12 Dec 2026): admins all stores, HR their stores, a store login its store.
 *  What each may see is decided in the database (report_source, 0044). No downloads except the superadmin's CSV. */
export default async function ReportsPage() {
  const { supabase, profile } = await requireProfile({ viewer: true });
  const admin = isAdminRole(profile.role);
  const [{ data, error }, emails] = await Promise.all([
    supabase.rpc("report_source"),
    admin ? emailStatus(supabase) : Promise.resolve(null),
    supabase.rpc("log_report_view").then(() => null, () => null),
  ]);
  return (
    <StaffPage me={profile} active="reports" title="Reports"
      subtitle={profile.role === "viewer" ? "Hiring and staff numbers for your stores." : profile.role === "branch" ? "Your store's hiring and staff numbers." : profile.role === "hr" ? "Your stores and your own work." : "Hiring, staff and HR work across all stores."}>
      <NoPrint />
      {error || !data
        ? <p className="card mx-4 p-4 text-sm text-red-700 sm:mx-6">Reports could not be loaded: {error?.message ?? "no data"}. If this is new, the database update 0044 may not have been run yet.</p>
        : <ReportsView src={data as ReportSource} emails={emails} />}
    </StaffPage>
  );
}

async function emailStatus(supabase: Awaited<ReturnType<typeof requireProfile>>["supabase"]): Promise<EmailStatus> {
  const [{ data: people }, { data: log }, { data: setting }] = await Promise.all([
    supabase.from("profiles").select("username, full_name, role, email").order("role").order("username"),
    supabase.from("report_email_log").select("username, slot, ok, error, sent_at").order("sent_at", { ascending: false }).limit(400),
    supabase.from("app_settings").select("value").eq("key", "report_emails").maybeSingle(),
  ]);
  const last = new Map<string, { slot: string; ok: boolean; error: string | null; sent_at: string }>();
  for (const l of log ?? []) if (!last.has(l.username)) last.set(l.username, l);
  const s = (setting?.value ?? {}) as { mode?: "off" | "test" | "on"; test_to?: string[] };
  return {
    ready: mailerReady(),
    mode: s.mode ?? "off",
    testTo: s.test_to ?? [],
    people: (people ?? []).filter((p) => p.username !== process.env.SYNC_USERNAME).map((p) => ({ ...p, last: last.get(p.username) ?? null })),
  };
}
