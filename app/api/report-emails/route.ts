import { NextResponse, type NextRequest } from "next/server";
import { createSyncClient } from "@/lib/supabase/sync";
import { createMailer, sendReport } from "@/lib/mailer";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Setting = { mode?: "off" | "test" | "on"; test_to?: string[] };

/**
 * Daily report emails. Supabase pg_cron calls this at 8:00 am IST (?slot=morning) and 9:00 pm IST (?slot=evening) with
 * "Authorization: Bearer $REPORT_EMAIL_SECRET". Admin > Reports > Daily emails sets the mode:
 * off = nobody, test = only the usernames in test_to, on = every login that has added an email address.
 * Report viewers (role viewer) are skipped at 9 pm: they get the morning email only.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.REPORT_EMAIL_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const slot = req.nextUrl.searchParams.get("slot");
  if (slot !== "morning" && slot !== "evening") return NextResponse.json({ error: "slot must be morning or evening" }, { status: 400 });

  try {
    const db = await createSyncClient();
    const { data: setting } = await db.from("app_settings").select("value").eq("key", "report_emails").maybeSingle();
    const s = (setting?.value ?? {}) as Setting;
    if (!s.mode || s.mode === "off") return NextResponse.json({ ok: true, mode: "off", sent: 0 });

    const { data: people, error } = await db.from("profiles").select("id, username, email, role").not("email", "is", null).order("username");
    if (error) throw new Error(error.message);
    const targets = (people ?? []).filter((p) => p.username !== process.env.SYNC_USERNAME
      // Report viewers get the 8 am email only (0045, answer 3b).
      && !(slot === "evening" && p.role === "viewer")
      && (s.mode === "on" || (s.test_to ?? []).includes(p.username)));

    // Already sent today (the job was started twice): skip.
    const { data: done } = await db.from("report_email_log").select("username")
      .eq("slot", slot).eq("ok", true).eq("day", new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()));
    const skip = new Set((done ?? []).map((d) => d.username));

    const mailer = createMailer();
    const results: { username: string; ok: boolean; error?: string }[] = [];
    for (const p of targets.filter((t) => !skip.has(t.username))) {
      const r = await sendReport(db, mailer, p.id, slot);
      await db.rpc("log_report_email", { p_slot: slot, p_username: p.username, p_email: r.email, p_ok: !r.error, p_error: r.error });
      results.push({ username: p.username, ok: !r.error, ...(r.error ? { error: r.error } : {}) });
    }
    mailer.close();
    return NextResponse.json({ ok: true, mode: s.mode, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
