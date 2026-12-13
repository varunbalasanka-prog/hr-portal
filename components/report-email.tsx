"use client";
import { useEffect, useState, useTransition } from "react";
import { sendMeTestReport, setMyEmail } from "@/app/actions/reports";
import { Flash, Modal } from "./ui";

/** Settings box: your email for the daily reports, and a button to send yourself one now. */
export function ReportEmailSettings({ email, morningOnly = false }: { email: string | null | undefined; morningOnly?: boolean }) {
  const [value, setValue] = useState(email ?? "");
  // What is saved now (updates as soon as Save works, without a page reload).
  const [saved, setSaved] = useState(email ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <section className="mt-5 space-y-2 border-t border-slate-200 pt-4 text-sm">
      <h3 className="font-bold">Daily report email</h3>
      <p className="text-slate-600">Your reports come to this address at {morningOnly ? "8 am" : "8 am and 9 pm"} every day.</p>
      <div className="flex flex-wrap gap-2">
        <input type="email" className="input min-w-0 flex-1" placeholder="you@example.com" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="email" aria-label="Email for daily reports" />
        <button type="button" className="btn-primary" disabled={pending} onClick={() => start(async () => { const r = await setMyEmail(value); setMsg(r); if (r.ok) setSaved(value.trim()); })}>Save email</button>
        <button type="button" className="btn-outline" disabled={pending || !saved} title={saved ? undefined : "Save your email first"} onClick={() => start(async () => setMsg(await sendMeTestReport()))}>Send me one now</button>
      </div>
      <Flash msg={msg} />
    </section>
  );
}

const LATER_KEY = "report-email-later";

/** Asked once a day until the person adds their email address (answer 5c: each person adds their own). */
export function ReportEmailPrompt({ email, morningOnly = false }: { email: string | null | undefined; morningOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (email) return;
    const today = new Date().toDateString();
    if (localStorage.getItem(LATER_KEY) !== today) setOpen(true);
  }, [email]);
  if (!open) return null;
  const later = () => { localStorage.setItem(LATER_KEY, new Date().toDateString()); setOpen(false); };
  return (
    <Modal open onClose={later} title="Add your email for daily reports">
      <form className="space-y-3 text-sm" onSubmit={(e) => {
        e.preventDefault();
        start(async () => { const r = await setMyEmail(value); setMsg(r); if (r.ok) setTimeout(() => setOpen(false), 1200); });
      }}>
        {morningOnly
          ? <p className="text-slate-700">Every day at <b>8 am</b> the portal emails you a short report for your stores: new applicants, interviews, joinings and staff numbers.</p>
          : <p className="text-slate-700">Every day at <b>8 am</b> and <b>9 pm</b> the portal emails you a short report of your own work: new applicants, interviews, joinings and what is due.</p>}
        <input type="email" required className="input" placeholder="you@example.com" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="email" aria-label="Your email address" />
        <Flash msg={msg} />
        <div className="flex gap-2">
          <button className="btn-primary" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          <button type="button" className="btn-ghost" onClick={later}>Later</button>
        </div>
        <p className="text-xs text-slate-500">You can change it any time under your name &gt; settings.</p>
      </form>
    </Modal>
  );
}
