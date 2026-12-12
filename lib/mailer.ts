import "server-only";
import nodemailer from "nodemailer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildReportEmail, type Slot } from "./report-email";
import type { ReportSource } from "./reports";

/**
 * Report emails go out through the Google Workspace mailbox (varun's answers 2a + 3b, 12 Dec 2026):
 *   SMTP_USER          the mailbox, e.g. maintanence@akshayavelli.com
 *   SMTP_APP_PASSWORD  a Google app password for that mailbox (16 letters), never the real password
 *   SMTP_FROM_NAME     optional, shown as the sender name (default "Balasanka HR Reports")
 */
export function mailerReady() {
  return !!process.env.SMTP_USER && !!process.env.SMTP_APP_PASSWORD;
}

export function createMailer() {
  if (!mailerReady()) throw new Error("Email is not set up yet (SMTP_USER and SMTP_APP_PASSWORD are missing in Vercel).");
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT || 465),
    secure: true,
    pool: true,
    maxConnections: 1,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_APP_PASSWORD!.replace(/\s/g, "") },
  });
}

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://hr.balasanka.in";

/** Builds and sends one person's report. Returns null when sent, or the reason it was not. */
export async function sendReport(
  db: SupabaseClient, mailer: ReturnType<typeof createMailer>, userId: string | null, slot: Slot | "test",
): Promise<{ username: string; email: string | null; error: string | null }> {
  const { data, error } = await db.rpc("report_source", userId ? { p_user: userId } : {});
  if (error || !data) return { username: "?", email: null, error: error?.message ?? "no data" };
  const src = data as ReportSource;
  const to = src.me.email;
  if (!to) return { username: src.me.username, email: null, error: "no email address set" };
  const hourIst = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const mail = buildReportEmail(src, slot === "test" ? (hourIst < 15 ? "morning" : "evening") : slot, appUrl());
  try {
    await mailer.sendMail({
      from: { name: process.env.SMTP_FROM_NAME || "Balasanka HR Reports", address: process.env.SMTP_USER! },
      to,
      subject: slot === "test" ? `[Test] ${mail.subject}` : mail.subject,
      text: mail.text,
      html: mail.html,
      headers: { "X-Auto-Response-Suppress": "All", "Auto-Submitted": "auto-generated" },
    });
    return { username: src.me.username, email: to, error: null };
  } catch (e) {
    return { username: src.me.username, email: to, error: (e as Error).message };
  }
}
