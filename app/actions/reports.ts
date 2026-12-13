"use server";
import { revalidatePath } from "next/cache";
import { requireProfile, requireSuperAdmin } from "@/lib/auth";
import { createMailer, mailerReady, sendReport } from "@/lib/mailer";

type Result = { ok: boolean; message: string };

/** Each person adds their own email address for the daily reports (answer 5c). Empty removes it. */
export async function setMyEmail(email: string): Promise<Result> {
  const { supabase } = await requireProfile({ viewer: true });
  const { error } = await supabase.rpc("set_my_email", { p_email: email });
  if (error) return { ok: false, message: error.message.includes("look right") ? "That email address does not look right." : error.message };
  revalidatePath("/", "layout");
  return { ok: true, message: email.trim() ? "Saved. Your reports will come to this address." : "Removed. You will not get report emails." };
}

/** Sends the signed-in person their own report now, to check it arrives. */
export async function sendMeTestReport(): Promise<Result> {
  const { supabase, profile } = await requireProfile({ viewer: true });
  if (!mailerReady()) return { ok: false, message: "Email sending is not set up yet. Ask varun to add the mailbox's app password." };
  const mailer = createMailer();
  const r = await sendReport(supabase, mailer, null, "test");
  mailer.close();
  await supabase.rpc("log_report_email", { p_slot: "test", p_username: profile.username, p_email: r.email, p_ok: !r.error, p_error: r.error });
  if (r.error === "no email address set") return { ok: false, message: "Add your email address first." };
  return r.error ? { ok: false, message: `Could not send: ${r.error}` } : { ok: true, message: `Sent to ${r.email}. Check your inbox (and spam) in a minute.` };
}

/** Superadmin: off / test (only chosen logins) / on (everyone with an email). */
export async function saveReportEmailMode(mode: "off" | "test" | "on", testTo: string[]): Promise<Result> {
  const { supabase } = await requireSuperAdmin();
  if (!["off", "test", "on"].includes(mode)) return { ok: false, message: "Unknown setting." };
  const clean = [...new Set(testTo.map((u) => u.trim()).filter(Boolean))].slice(0, 50);
  const { error } = await supabase.from("app_settings").upsert({ key: "report_emails", value: { mode, test_to: clean }, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/reports");
  return { ok: true, message: mode === "on" ? "Daily emails are on for everyone with an email address." : mode === "test" ? `Test mode: only ${clean.join(", ") || "nobody"}.` : "Daily emails are off." };
}
