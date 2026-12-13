"use client";
import { useMemo, useState, useTransition } from "react";
import { Modal, Flash } from "@/components/ui";
import { categorize } from "@/lib/categorize";
import { formatDate, formatDateTime, isoToIstDate } from "@/lib/dates";
import { saveReportEmailMode } from "@/app/actions/reports";
import {
  PERIOD_LABELS, bySource, compare, currentStore, exitReasons, funnel, headline, hiringByStore, hiringNumbers, hrScorecard, maskMobile, periodFor,
  previousPeriod, staffByStore, staffNumbers, storeDay, storeOfCandidate, todoFor, waiting,
  type Change, type Period, type PeriodKey, type ReportSource,
} from "@/lib/reports";
import type { Candidate } from "@/lib/types";
import { MissingWork, type MissedRow } from "./missing-work";

export type EmailStatus = {
  ready: boolean; mode: "off" | "test" | "on"; testTo: string[];
  people: { username: string; full_name: string; role: string; email: string | null; last: { slot: string; ok: boolean; error: string | null; sent_at: string } | null }[];
};

type Tab = "overview" | "hiring" | "staff" | "work" | "emails";
type Drill = { title: string; rows: Candidate[] } | null;

const day = (iso: string | null | undefined) => (iso ? (iso.length === 10 ? iso : isoToIstDate(iso)) : null);
const inP = (d: string | null | undefined, p: Period) => !!d && d >= p.from && d <= p.to;
const pctText = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");

export function ReportsView({ src: all, emails }: { src: ReportSource; emails: EmailStatus | null }) {
  const role = all.me.role;
  const admin = role === "admin" || role === "superadmin";
  const store = role === "branch";
  const viewer = role === "viewer";
  const [tab, setTab] = useState<Tab>("overview");
  const [pk, setPk] = useState<PeriodKey>("month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [storeId, setStoreId] = useState("");
  const [hr, setHr] = useState("");
  const [drill, setDrill] = useState<Drill>(null);

  // Store / HR filters cut the same data down further.
  const src = useMemo<ReportSource>(() => {
    if (!storeId && !hr) return all;
    const b = all.branches.find((x) => x.id === storeId);
    const cands = all.candidates.filter((c) => (!b || c.branch_id === b.id || (!c.branch_id && c.applied_locations?.[0] === b.name)) && (!hr || c.assigned_hr === hr));
    const emps = all.employments.filter((e) => !b || currentStore(e) === b.id || (e.positions ?? []).some((x) => x.branch_id === b.id));
    const empIds = new Set(emps.map((e) => e.id));
    return {
      ...all, candidates: cands, employments: emps, branches: b ? [b] : all.branches,
      exits: all.exits.filter((x) => empIds.has(x.employment_id)), appraisals: all.appraisals.filter((x) => empIds.has(x.employment_id)),
      manpower: all.manpower.filter((m) => !b || m.branch_id === b.id),
      missed: all.missed.filter((m) => !hr || m.hr === hr), overdue: all.overdue.filter((m) => !hr || m.hr === hr), hrs: hr ? [hr] : all.hrs,
    };
  }, [all, storeId, hr]);

  const p = periodFor(pk, all.today, custom);
  const tabs: [Tab, string][] = viewer ? [["overview", "Overview"]] : [["overview", "Overview"], ...(store ? [] : [["hiring", "Hiring"] as [Tab, string]]), ["staff", "Staff"],
    ...(store ? [] : [["work", "HR work"] as [Tab, string]]), ...(admin ? [["emails", "Daily emails"] as [Tab, string]] : [])];

  return (
    // Copying from report tables is switched off; it slows bulk copying but can't stop screenshots.
    <div className="select-none space-y-4 px-4 sm:px-6" onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
      <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === k ? "border-brand text-brand" : "border-transparent text-slate-500 hover:text-slate-800"}`}>{label}</button>
        ))}
      </div>

      {tab !== "emails" && (
        <div className="card flex flex-wrap items-end gap-2 p-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Period">
            {(Object.keys(PERIOD_LABELS) as Exclude<PeriodKey, "custom">[]).map((k) => (
              <button key={k} onClick={() => setPk(k)} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${pk === k ? "bg-brand text-white ring-brand" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"}`}>{PERIOD_LABELS[k]}</button>
            ))}
            {admin && <button onClick={() => setPk("custom")} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${pk === "custom" ? "bg-brand text-white ring-brand" : "bg-white text-slate-700 ring-slate-300"}`}>Pick dates</button>}
          </div>
          {pk === "custom" && <>
            <label className="text-xs"><span className="label">From</span><input type="date" className="input" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></label>
            <label className="text-xs"><span className="label">To</span><input type="date" className="input" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></label>
          </>}
          <div className="ml-auto flex flex-wrap gap-2">
            {all.branches.length > 1 && (
              <select className="input !w-auto" value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="Store">
                <option value="">{admin ? "All stores" : "All my stores"}</option>
                {all.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            {admin && all.hrs.length > 1 && (
              <select className="input !w-auto" value={hr} onChange={(e) => setHr(e.target.value)} aria-label="HR">
                <option value="">All HR</option>
                {all.hrs.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            )}
            {role === "superadmin" && <a className="btn-outline" href={`/api/export?${new URLSearchParams({ from: p.from, to: p.to })}`} title="Superadmin only. Every download is recorded in Change history.">Download CSV (superadmin)</a>}
          </div>
        </div>
      )}

      {tab !== "emails" && (
        <p className="rounded-lg border-l-4 border-sky-600 bg-sky-50 px-4 py-3 text-[15px] leading-relaxed text-slate-800">
          {headline(src, p)} <span className="text-xs text-slate-500">({formatDate(p.from)}{p.from !== p.to ? ` to ${formatDate(p.to)}` : ""}, compared with {p.compareLabel})</span>
        </p>
      )}

      {tab === "overview" && viewer && <ViewerOverview src={src} p={p} />}
      {tab === "overview" && !viewer && <Overview src={src} p={p} store={store} admin={admin} onDrill={setDrill} />}
      {tab === "hiring" && <Hiring src={src} p={p} admin={admin} onDrill={setDrill} />}
      {tab === "staff" && <Staff src={src} p={p} store={store} />}
      {tab === "work" && <Work src={src} />}
      {tab === "emails" && emails && <Emails status={emails} superadmin={role === "superadmin"} />}

      <Modal open={!!drill} onClose={() => setDrill(null)} title={drill?.title ?? ""} wide>
        <div className="max-h-[60vh] overflow-y-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b text-left text-slate-500"><th className="py-1">Name</th><th>Mobile</th><th>Store</th>{!store && <th>HR</th>}<th>Status</th></tr></thead>
            <tbody>{drill?.rows.map((c) => (
              <tr key={c.id} className="border-b"><td className="py-1 font-semibold">{c.name}</td><td className="tabular-nums">{maskMobile(c.mobile)}</td>
                <td>{storeOfCandidate(c, new Map(src.branches.map((b) => [b.id, b])))}</td>{!store && <td>{c.assigned_hr}</td>}<td>{categorize(c).label}</td></tr>
            ))}</tbody>
          </table>
          {drill?.rows.length === 0 && <p className="py-3 text-center text-xs text-slate-500">Nobody.</p>}
          <p className="mt-2 text-xs text-slate-500">Mobiles are partly hidden in reports. Open the person from the dashboard to call them.</p>
        </div>
      </Modal>
    </div>
  );
}

function Arrow({ c, goodUp = true }: { c: Change; goodUp?: boolean }) {
  if (c.diff === 0) return <span className="text-xs text-slate-400">same as before</span>;
  const good = (c.diff > 0) === goodUp;
  return <span className={`text-xs font-semibold ${good ? "text-emerald-700" : "text-red-700"}`}>{c.diff > 0 ? "▲" : "▼"} {Math.abs(c.diff)} vs before ({c.before})</span>;
}

function Stat({ title, value, sub, help, onClick }: { title: string; value: React.ReactNode; sub?: React.ReactNode; help?: string; onClick?: () => void }) {
  const inner = <>
    <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</div>
    <div className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{value}</div>
    {sub && <div className="mt-0.5">{sub}</div>}
    {help && <div className="mt-1 text-xs text-slate-500">{help}</div>}
  </>;
  return onClick
    ? <button onClick={onClick} className="card p-3 text-left hover:shadow-md">{inner}</button>
    : <div className="card p-3">{inner}</div>;
}

function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <section className="card overflow-x-auto p-4">
      <h2 className="text-sm font-bold">{title}</h2>
      {help && <p className="mb-2 text-xs text-slate-500">{help}</p>}
      {children}
    </section>
  );
}

function Overview({ src, p, store, admin, onDrill }: { src: ReportSource; p: Period; store: boolean; admin: boolean; onDrill: (d: Drill) => void }) {
  const c = compare(src, p);
  const s = staffNumbers(src.employments, p);
  const w = waiting(src);
  const pick = (title: string, f: (x: Candidate) => boolean) => () => onDrill({ title, rows: src.candidates.filter(f) });
  const today = src.today;
  const sd = storeDay(src, today);
  const todo = todoFor(src, today);
  const needs: [string, number][] = store ? [] : [
    ["Overdue follow-ups", w.overdue], ["Age review", w.ageReview], ["Confirmations due this week", w.confirmations],
    ["Exit interviews to take", w.exitInterviews], ["Payroll to complete", w.payroll],
    ...(admin ? [["Interview results to approve", w.adminApproval], ["Salaries to approve", w.salaryApproval], ["Appraisals to approve", w.appraisalsToApprove],
      ["Manpower requests to decide", w.manpowerToDecide], ["Re-apply folder", w.reapply]] as [string, number][] : []),
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!store && <Stat title="New applicants" value={c.applied.now} sub={<Arrow c={c.applied} />} help="Applied online or walked in" onClick={pick("New applicants", (x) => inP(day(x.received_at), p))} />}
        <Stat title="Interviews" value={c.interviews.now} sub={<Arrow c={c.interviews} />} help="Interview date in this period" onClick={pick("Interviews", (x) => inP(day(x.interview_at), p))} />
        <Stat title="Joined" value={c.joined.now} sub={<Arrow c={c.joined} />} help="Started work in this period" onClick={pick("Joined", (x) => inP(day(x.actual_joining_date), p))} />
        {store
          ? <Stat title="Staff working now" value={s.workingNow} help={`${s.joined} joined, ${s.left} left in this period`} />
          : <Stat title="Not taken forward" value={c.rejected.now} sub={<Arrow c={c.rejected} goodUp={false} />} help="Rejected by us at screening or interview" onClick={pick("Not taken forward", (x) => inP(day(x.rejected_at), p))} />}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {store ? <>
          <Section title="Today's interviews" help="People coming to your store today.">
            {sd.interviews.length ? <ul className="list-disc pl-5 text-sm">{sd.interviews.map((x, i) => <li key={i}>{x.who}{x.at ? `, ${formatDateTime(x.at).slice(-8)}` : ""}</li>)}</ul> : <p className="text-sm text-slate-500">None.</p>}
          </Section>
          <Section title="Joining today" help="New staff starting today.">
            {sd.joinings.length ? <ul className="list-disc pl-5 text-sm">{sd.joinings.map((x, i) => <li key={i}>{x.who}{x.post ? ` (${x.post})` : ""}</li>)}</ul> : <p className="text-sm text-slate-500">Nobody.</p>}
          </Section>
        </> : <>
          <Section title="Needs attention now" help="Counts, not tied to the period above.">
            <ul className="divide-y divide-slate-100 text-sm">
              {needs.map(([k, n]) => <li key={k} className="flex justify-between py-1.5"><span>{k}</span><b className={`tabular-nums ${n ? "text-red-700" : "text-slate-400"}`}>{n}</b></li>)}
            </ul>
          </Section>
          <Section title={`Today's work (${todo.length})`} help={admin ? "Tasks due today or overdue, per HR." : "Your calls and follow-ups due today or overdue."}>
            {admin
              ? <ul className="divide-y divide-slate-100 text-sm">{src.hrs.map((h) => <li key={h} className="flex justify-between py-1.5"><span>{h}</span><b className="tabular-nums">{todo.filter((t) => t.hr === h).length}</b></li>)}</ul>
              : todo.length ? <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">{todo.map((t, i) => <li key={i} className="py-1.5"><b>{t.who}</b>: {t.task} <span className="text-xs text-slate-500">· {t.store}{t.at ? ` · ${formatDateTime(t.at)}` : ""}</span></li>)}</ul>
              : <p className="text-sm text-slate-500">Nothing due.</p>}
          </Section>
        </>}
      </div>
    </div>
  );
}

/** Report viewers (0045, answers 2c + 5b): numbers only, nothing to click through to people. */
function ViewerOverview({ src, p }: { src: ReportSource; p: Period }) {
  const c = compare(src, p);
  const s = staffNumbers(src.employments, p);
  const staff = new Map(staffByStore(src.employments, p, src.branches).map((r) => [r.store, r]));
  const byId = new Map(src.branches.map((b) => [b.id, b]));
  const rows = src.branches.map((b) => {
    const h = hiringNumbers(src.candidates.filter((x) => storeOfCandidate(x, byId) === b.name), p);
    const st = staff.get(b.name);
    return { store: b.name, applied: h.applied, interviews: h.interviews, joined: h.joined, working: st?.working ?? 0, left: st?.left ?? 0 };
  });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat title="New applicants" value={c.applied.now} sub={<Arrow c={c.applied} />} help="Applied online or walked in" />
        <Stat title="Interviews" value={c.interviews.now} sub={<Arrow c={c.interviews} />} help="Interview date in this period" />
        <Stat title="Joined" value={c.joined.now} sub={<Arrow c={c.joined} />} help="Started work in this period" />
        <Stat title="Not taken forward" value={c.rejected.now} sub={<Arrow c={c.rejected} goodUp={false} />} help="Rejected at screening or interview" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Stat title="Staff working now" value={s.workingNow} />
        <Stat title="Staff joined" value={s.joined} help="In this period" />
        <Stat title="Staff left" value={s.left} help={s.attritionPct === null ? "In this period" : `In this period · attrition ${s.attritionPct}%`} />
      </div>
      {rows.length > 1 && (
        <Section title="By store" help="Applicants, interviews and joinings in this period; staff working now and who left in this period.">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-1.5">Store</th><th className="text-right">Applied</th><th className="text-right">Interviews</th><th className="text-right">Joined</th><th className="text-right">Working now</th><th className="text-right">Left</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.store} className="border-b last:border-0"><td className="py-1.5 font-medium">{r.store}</td><td className="text-right tabular-nums">{r.applied}</td>
                <td className="text-right tabular-nums">{r.interviews}</td><td className="text-right tabular-nums">{r.joined}</td>
                <td className="text-right tabular-nums">{r.working}</td><td className={`text-right tabular-nums ${r.left ? "text-red-700" : ""}`}>{r.left}</td></tr>
            ))}</tbody>
          </table>
        </Section>
      )}
    </div>
  );
}

function Hiring({ src, p, admin, onDrill }: { src: ReportSource; p: Period; admin: boolean; onDrill: (d: Drill) => void }) {
  const f = funnel(src.candidates, p);
  const stores = hiringByStore(src.candidates, p, new Map(src.branches.map((b) => [b.id, b])));
  const sources = bySource(src.candidates, p);
  const card = hrScorecard(src, p);
  const top = f.steps[0].n;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Section title="How far applicants got" help={`Of the ${top} people who applied in this period, how many reached each step.`}>
          {f.steps.map((s, i) => (
            <div key={s.label} className="mb-2">
              <div className="flex justify-between text-sm"><span>{s.label}</span><span className="tabular-nums"><b>{s.n}</b>{i > 0 && <span className="text-xs text-slate-500"> · {pctText(s.n, f.steps[i - 1].n)} of {f.steps[i - 1].label.toLowerCase()}</span>}</span></div>
              <div className="h-2.5 rounded bg-slate-100"><div className="h-2.5 rounded bg-sky-600" style={{ width: top ? `${(s.n / top) * 100}%` : 0 }} /></div>
            </div>
          ))}
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded bg-slate-50 p-2"><dt className="text-slate-500">Days from applying to joining (middle value)</dt><dd className="text-xl font-bold tabular-nums">{f.medianDaysToJoin ?? "–"}</dd></div>
            <div className="rounded bg-slate-50 p-2"><dt className="text-slate-500">Offers accepted</dt><dd className="text-xl font-bold tabular-nums">{f.offerAcceptPct === null ? "–" : `${f.offerAcceptPct}%`}</dd></div>
            <div className="rounded bg-slate-50 p-2"><dt className="text-slate-500">Referred by staff</dt><dd className="text-xl font-bold tabular-nums">{f.referred}</dd></div>
          </dl>
        </Section>
        <Section title="Where applicants come from" help="Join rate = out of every 100 applicants from this source, how many joined.">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-1.5">Source</th><th className="text-right">Applied</th><th className="text-right">Joined</th><th className="text-right">Join rate</th></tr></thead>
            <tbody>{sources.map((r) => <tr key={r.source} className="border-b last:border-0"><td className="py-1.5">{r.source}</td><td className="text-right tabular-nums">{r.applied}</td><td className="text-right tabular-nums">{r.joined}</td><td className="text-right tabular-nums">{pctText(r.joined, r.applied)}</td></tr>)}</tbody>
          </table>
          {sources.length === 0 && <p className="py-2 text-sm text-slate-500">No applicants in this period.</p>}
        </Section>
      </div>

      <Section title="By store" help="What happened at each store in this period. Tap a store to see the people.">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-1.5">Store</th><th className="text-right">Applied</th><th className="text-right">Interviews</th><th className="text-right">Joined</th><th className="text-right">Not taken forward</th><th className="text-right">Still in follow-up</th></tr></thead>
          <tbody>{stores.map((r) => (
            <tr key={r.store} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => onDrill({ title: `${r.store}: applied in this period`, rows: src.candidates.filter((c) => inP(day(c.received_at), p) && storeOfCandidate(c, new Map(src.branches.map((b) => [b.id, b]))) === r.store) })}>
              <td className="py-1.5 font-medium">{r.store}</td><td className="text-right tabular-nums">{r.applied}</td><td className="text-right tabular-nums">{r.interviews}</td>
              <td className="text-right tabular-nums">{r.joined}</td><td className="text-right tabular-nums">{r.rejected}</td><td className="text-right tabular-nums">{r.inFollowup}</td>
            </tr>
          ))}</tbody>
        </table>
      </Section>

      <Section title={admin ? "HR scorecard" : "Your scorecard"} help="Hours to first call = how long after applying the person got their first call (middle value).">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-1.5">HR</th><th className="text-right">New applicants</th><th className="text-right">First calls made</th><th className="text-right">Hours to first call</th><th className="text-right">Joined</th><th className="text-right">Missed tasks</th><th className="text-right">Overdue now</th></tr></thead>
          <tbody>{card.map((r) => (
            <tr key={r.hr} className="border-b last:border-0"><td className="py-1.5 font-medium">{r.hr}</td><td className="text-right tabular-nums">{r.received}</td><td className="text-right tabular-nums">{r.called}</td>
              <td className="text-right tabular-nums">{r.hoursToFirstCall ?? "–"}</td><td className="text-right tabular-nums">{r.joined}</td>
              <td className={`text-right tabular-nums ${r.missed ? "text-red-700" : ""}`}>{r.missed}</td><td className={`text-right tabular-nums ${r.overdueNow ? "text-red-700" : ""}`}>{r.overdueNow}</td></tr>
          ))}</tbody>
        </table>
      </Section>
    </div>
  );
}

function Staff({ src, p, store }: { src: ReportSource; p: Period; store: boolean }) {
  const s = staffNumbers(src.employments, p);
  const before = staffNumbers(src.employments, previousPeriod(p));
  const rows = staffByStore(src.employments, p, src.branches);
  const reasons = exitReasons(src.employments, p);
  const names = new Map(src.employments.map((e) => [e.id, e.name]));
  const branchName = new Map(src.branches.map((b) => [b.id, b.name]));
  const openExits = src.exits.filter((x) => x.status === "raised" || x.status === "confirmed");
  const openMp = src.manpower.filter((m) => m.status === "requested" || m.status === "approved");
  const appr = { interviewed: 0, proposed: 0, approved: 0, rejected: 0 };
  src.appraisals.filter((a) => inP(day(a.interview_on ?? a.proposed_at), p)).forEach((a) => appr[a.status]++);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat title="Working now" value={s.workingNow} />
        <Stat title="Joined" value={s.joined} sub={<Arrow c={{ now: s.joined, before: before.joined, diff: s.joined - before.joined }} />} />
        <Stat title="Left" value={s.left} sub={<Arrow c={{ now: s.left, before: before.left, diff: s.left - before.left }} goodUp={false} />} />
        <Stat title="Attrition" value={s.attritionPct === null ? "–" : `${s.attritionPct}%`} help="People who left ÷ average staff in the period" />
      </div>

      <Section title="Staff by store" help="Working now, and who joined or left in this period. A move to another store in the same group is not counted as leaving.">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-1.5">Store</th><th className="text-right">Working now</th><th className="text-right">Joined</th><th className="text-right">Left</th><th className="text-right">Attrition</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.store} className="border-b last:border-0"><td className="py-1.5 font-medium">{r.store}</td><td className="text-right tabular-nums">{r.working}</td><td className="text-right tabular-nums">{r.joined}</td>
              <td className={`text-right tabular-nums ${r.left ? "text-red-700" : ""}`}>{r.left}</td><td className="text-right tabular-nums">{r.attritionPct === null ? "–" : `${r.attritionPct}%`}</td></tr>
          ))}</tbody>
        </table>
      </Section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {!store && (
          <Section title="Why people left" help="Top reasons in this period.">
            {reasons.length ? <ul className="divide-y divide-slate-100 text-sm">{reasons.map((r) => <li key={r.reason} className="flex justify-between py-1.5"><span>{r.reason}</span><b className="tabular-nums">{r.n}</b></li>)}</ul> : <p className="text-sm text-slate-500">Nobody left in this period.</p>}
          </Section>
        )}
        <Section title={`Resignations in progress (${openExits.length})`} help="Raised but not yet relieved.">
          {openExits.length ? <ul className="divide-y divide-slate-100 text-sm">{openExits.map((x) => <li key={x.employment_id} className="py-1.5"><b>{names.get(x.employment_id) ?? "–"}</b> <span className="text-xs text-slate-500">· last day {formatDate(x.last_day)}{!store && x.interview_status === "pending" ? " · exit interview pending" : ""}</span></li>)}</ul> : <p className="text-sm text-slate-500">None.</p>}
        </Section>
        <Section title={`Open manpower requests (${openMp.length})`} help="Requested or approved, not yet filled.">
          {openMp.length ? <ul className="divide-y divide-slate-100 text-sm">{openMp.map((m) => (
            <li key={m.id} className="py-1.5"><b>{m.post}</b> × {m.headcount} <span className="text-xs text-slate-500">· {branchName.get(m.branch_id)} · {m.status === "requested" ? "waiting for decision" : `${m.hired ?? 0} hired`}{m.needed_by ? ` · needed by ${formatDate(m.needed_by)}` : ""}</span>
              {m.status === "approved" && m.needed_by && m.needed_by < src.today && (m.hired ?? 0) < m.headcount && <span className="ml-1 text-xs font-semibold text-red-700">late</span>}</li>
          ))}</ul> : <p className="text-sm text-slate-500">None.</p>}
        </Section>
        {!store && (
          <Section title="Appraisals in this period">
            <ul className="divide-y divide-slate-100 text-sm">
              {([["Interviewed", appr.interviewed], ["Waiting for admin approval", appr.proposed], ["Approved", appr.approved], ["Not approved", appr.rejected]] as [string, number][])
                .map(([k, n]) => <li key={k} className="flex justify-between py-1.5"><span>{k}</span><b className="tabular-nums">{n}</b></li>)}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}

function Work({ src }: { src: ReportSource }) {
  const name = new Map(src.candidates.map((c) => [c.id, c.name]));
  const rows: MissedRow[] = src.missed.map((m) => ({ ...m, status: null }));
  const now: MissedRow[] = src.overdue.map((o) => ({ day: src.today, hr: o.hr, candidate: name.get(o.candidate_id) ?? "–", task: o.task, due_at: o.due_at, status: null }));
  return <div className="-mx-4 sm:-mx-6"><MissingWork rows={rows} now={now} hrs={src.hrs} /></div>;
}

function Emails({ status, superadmin }: { status: EmailStatus; superadmin: boolean }) {
  const [mode, setMode] = useState(status.mode);
  const [testTo, setTestTo] = useState(status.testTo.join(", "));
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const withEmail = status.people.filter((x) => x.email).length;
  const MODE: Record<string, string> = { off: "Off: nobody gets emails", test: "Test: only the logins listed below", on: "On: everyone who added an email" };
  return (
    <div className="space-y-4">
      <Section title="Daily report emails" help="Sent at 8:00 am and 9:00 pm IST from the maintenance mailbox. Each person gets only their own report: counts and first names, no mobiles or salaries.">
        {!status.ready && <p className="mb-2 rounded bg-amber-50 p-2 text-sm text-amber-900">Sending is not set up yet: the mailbox's app password still has to be added in Vercel.</p>}
        <p className="text-sm">{withEmail} of {status.people.length} logins have added an email address. Now: <b>{MODE[status.mode]}</b>.</p>
        {superadmin && (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-xs"><span className="label">Sending</span>
              <select className="input" value={mode} onChange={(e) => setMode(e.target.value as EmailStatus["mode"])}>
                {Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {mode === "test" && <label className="min-w-60 flex-1 text-xs"><span className="label">Test logins (comma separated)</span><input className="input" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></label>}
            <button className="btn-primary" disabled={pending} onClick={() => start(async () => setMsg(await saveReportEmailMode(mode, testTo.split(","))))}>Save</button>
          </div>
        )}
        <Flash msg={msg} />
      </Section>
      <Section title="Who gets them" help="People add their own address under their name > settings. Last send shows the newest email or failure.">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-slate-500"><th className="py-1.5">Login</th><th>Role</th><th>Email</th><th>Last send</th></tr></thead>
          <tbody>{status.people.map((x) => (
            <tr key={x.username} className="border-b last:border-0">
              <td className="py-1.5 font-medium">{x.username}</td><td className="text-xs">{x.role === "branch" ? "store" : x.role}</td>
              <td className={x.email ? "" : "text-xs text-amber-700"}>{x.email ?? "not added yet"}</td>
              <td className="text-xs">{x.last ? <span className={x.last.ok ? "text-emerald-700" : "text-red-700"}>{x.last.ok ? "Sent" : `Failed: ${x.last.error}`} · {x.last.slot} · {formatDateTime(x.last.sent_at)}</span> : "–"}</td>
            </tr>
          ))}</tbody>
        </table>
      </Section>
    </div>
  );
}

