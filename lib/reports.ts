// Reports for every role (0044_reports_and_daily_emails.sql). The database function report_source() cuts the data down to
// what one person may see; everything here is plain arithmetic on that, shared by the Reports page and the daily emails.
import { categorize, isTodaysWork } from "./categorize";
import { isoToIstDate } from "./dates";
import { sourceLabel } from "./sources";
import type { Candidate, Role } from "./types";

export type RBranch = { id: string; name: string; division: string | null; hr: string };
export type RPosition = { branch_id: string; designation: string | null; from: string; to: string | null; change: string };
export type REmployment = { id: string; name: string; joined_on: string; left_on: string | null; exit_type: string | null; exit_reason: string | null; positions: RPosition[] | null };
export type RExit = { employment_id: string; status: "raised" | "confirmed" | "relieved" | "cancelled"; kind: string; last_day: string; interview_status: string; raised_at: string; relieved_at: string | null };
export type RAppraisal = { employment_id: string; status: "interviewed" | "proposed" | "approved" | "rejected"; interview_on: string | null; proposed_at: string | null; decided_at: string | null };
export type RManpower = { id: string; branch_id: string; post: string; kind: string; headcount: number; hired: number | null; status: string; needed_by: string | null; created_at: string; approved_at: string | null };
export type RMissed = { day: string; hr: string; candidate: string; task: string; due_at: string | null };
export type ROverdue = { hr: string; candidate_id: string; task: string; due_at: string | null };

export interface ReportSource {
  me: { id: string; username: string; full_name: string; role: Role; branch_id: string | null; email: string | null };
  today: string;
  generated_at: string;
  branches: RBranch[];
  hrs: string[];
  candidates: Candidate[];
  employments: REmployment[];
  exits: RExit[];
  appraisals: RAppraisal[];
  manpower: RManpower[];
  missed: RMissed[];
  overdue: ROverdue[];
}

// ---------------------------------------------------------------------------
// Dates (all YYYY-MM-DD in IST)
// ---------------------------------------------------------------------------
const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
const fromDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => fromDate(new Date(toDate(d).getTime() + n * 86_400_000));
export const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);

export type PeriodKey = "today" | "yesterday" | "week" | "month" | "last_month" | "90d" | "custom";
export interface Period { key: PeriodKey; from: string; to: string; label: string; compareLabel: string }

export const PERIOD_LABELS: Record<Exclude<PeriodKey, "custom">, string> = {
  today: "Today", yesterday: "Yesterday", week: "This week", month: "This month", last_month: "Last month", "90d": "Last 90 days",
};

export function periodFor(key: PeriodKey, today: string, custom?: { from: string; to: string }): Period {
  const [y, m] = today.split("-").map(Number);
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (key) {
    case "today": return { key, from: today, to: today, label: "Today", compareLabel: "yesterday" };
    case "yesterday": { const d = addDays(today, -1); return { key, from: d, to: d, label: "Yesterday", compareLabel: "the day before" }; }
    case "week": {
      const dow = (toDate(today).getUTCDay() + 6) % 7; // Monday = 0
      return { key, from: addDays(today, -dow), to: today, label: "This week", compareLabel: "the same days last week" };
    }
    case "month": return { key, from: monthStart, to: today, label: "This month", compareLabel: "the same days last month" };
    case "last_month": {
      const start = fromDate(new Date(Date.UTC(y, m - 2, 1)));
      return { key, from: start, to: addDays(monthStart, -1), label: "Last month", compareLabel: "the month before" };
    }
    case "90d": return { key, from: addDays(today, -89), to: today, label: "Last 90 days", compareLabel: "the 90 days before" };
    default: {
      const from = custom?.from || addDays(today, -29), to = custom?.to || today;
      return { key: "custom", from: from <= to ? from : to, to: from <= to ? to : from, label: `${from} to ${to}`, compareLabel: "the same number of days before" };
    }
  }
}

/** The period just before, the same length. "This month" (1st to today) compares with the same days of last month. */
export function previousPeriod(p: Period): Period {
  if (p.key === "month") {
    const [y, m, d] = p.to.split("-").map(Number);
    const start = fromDate(new Date(Date.UTC(y, m - 2, 1)));
    const lastDay = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
    return { ...p, from: start, to: `${start.slice(0, 8)}${String(Math.min(d, lastDay)).padStart(2, "0")}` };
  }
  if (p.key === "last_month") {
    const [y, m] = p.from.split("-").map(Number);
    const start = fromDate(new Date(Date.UTC(y, m - 2, 1)));
    return { ...p, from: start, to: addDays(p.from, -1) };
  }
  const len = daysBetween(p.from, p.to) + 1;
  return { ...p, from: addDays(p.from, -len), to: addDays(p.from, -1) };
}

const inP = (d: string | null | undefined, p: Period) => !!d && d >= p.from && d <= p.to;
const day = (iso: string | null | undefined) => (iso ? (iso.length === 10 ? iso : isoToIstDate(iso)) : null);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
/** "98xxxxxx21": enough to tell people apart, not enough to copy. */
export function maskMobile(m: string | null | undefined): string {
  const s = String(m ?? "").replace(/\D/g, "");
  if (s.length < 6) return s ? "xxxx" : "";
  return `${s.slice(0, 2)}${"x".repeat(s.length - 4)}${s.slice(-2)}`;
}

/** First name for emails: skips leading initials ("S. Priya" -> "Priya", "V Nithin Kumar" -> "Nithin"). */
export function firstName(name: string | null | undefined): string {
  const parts = String(name ?? "").replace(/\./g, " ").split(/\s+/).filter(Boolean);
  const word = parts.find((w) => w.length > 2) ?? parts[0] ?? "";
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};

export type Change = { now: number; before: number; diff: number };
const change = (now: number, before: number): Change => ({ now, before, diff: now - before });

export function storeOfCandidate(c: Candidate, branches: Map<string, RBranch>): string {
  return (c.branch_id && branches.get(c.branch_id)?.name) || c.applied_locations?.[0] || "Unassigned";
}

/** The store a stint was at on a day (or its last store). */
export function storeOn(e: REmployment, d: string): string | null {
  const lines = [...(e.positions ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  const at = lines.filter((p) => p.from <= d && (!p.to || p.to >= d)).pop();
  return (at ?? lines[lines.length - 1])?.branch_id ?? null;
}
export const currentStore = (e: REmployment) => storeOn(e, "9999-12-31");

// ---------------------------------------------------------------------------
// Hiring: what happened in a period
// ---------------------------------------------------------------------------
export interface HiringNumbers {
  applied: number; walkins: number; online: number; interviews: number; joined: number; rejected: number;
}

export function hiringNumbers(cands: Candidate[], p: Period): HiringNumbers {
  const n: HiringNumbers = { applied: 0, walkins: 0, online: 0, interviews: 0, joined: 0, rejected: 0 };
  for (const c of cands) {
    if (inP(day(c.received_at), p)) { n.applied++; if (c.source === "walkin") n.walkins++; else n.online++; }
    if (inP(day(c.interview_at), p)) n.interviews++;
    if (inP(day(c.actual_joining_date), p)) n.joined++;
    if (inP(day(c.rejected_at), p)) n.rejected++;
  }
  return n;
}

/** Of the people who applied in the period, how far each got (each step counts everyone who went further). */
export function funnel(cands: Candidate[], p: Period) {
  const cohort = cands.filter((c) => inP(day(c.received_at), p));
  const step = (c: Candidate) => {
    const joined = !!c.actual_joining_date;
    const offered = !!c.expected_joining_date || !!c.offer_response || joined;
    const interviewed = !!c.interview_at || offered;
    const contacted = !!c.first_call_at || c.calling_status === "Contacted" || interviewed;
    return { contacted, interviewed, offered, joined };
  };
  const s = cohort.map(step);
  const days = cohort.filter((c) => c.actual_joining_date).map((c) => daysBetween(day(c.received_at)!, day(c.actual_joining_date)!)).filter((d) => d >= 0);
  const answered = cohort.filter((c) => c.offer_response);
  return {
    steps: [
      { label: "Applied", n: cohort.length },
      { label: "Called", n: s.filter((x) => x.contacted).length },
      { label: "Interviewed", n: s.filter((x) => x.interviewed).length },
      { label: "Selected", n: s.filter((x) => x.offered).length },
      { label: "Joined", n: s.filter((x) => x.joined).length },
    ],
    medianDaysToJoin: median(days),
    offerAcceptPct: pct(answered.filter((c) => c.offer_response === "accepted").length, answered.length),
    referred: cohort.filter((c) => c.referred_by).length,
  };
}

export type StoreRow = { store: string; applied: number; interviews: number; joined: number; rejected: number; inFollowup: number };

export function hiringByStore(cands: Candidate[], p: Period, branches: Map<string, RBranch>): StoreRow[] {
  const m = new Map<string, StoreRow>();
  const row = (s: string) => m.get(s) ?? m.set(s, { store: s, applied: 0, interviews: 0, joined: 0, rejected: 0, inFollowup: 0 }).get(s)!;
  for (const c of cands) {
    const s = storeOfCandidate(c, branches);
    if (inP(day(c.received_at), p)) { row(s).applied++; if (categorize(c).active) row(s).inFollowup++; }
    if (inP(day(c.interview_at), p)) row(s).interviews++;
    if (inP(day(c.actual_joining_date), p)) row(s).joined++;
    if (inP(day(c.rejected_at), p)) row(s).rejected++;
  }
  return [...m.values()].sort((a, b) => b.applied - a.applied || a.store.localeCompare(b.store));
}

export function bySource(cands: Candidate[], p: Period) {
  const m = new Map<string, { source: string; applied: number; joined: number }>();
  for (const c of cands.filter((x) => inP(day(x.received_at), p))) {
    const k = c.source === "walkin" ? "Walk-in" : sourceLabel(c.source_channel);
    const r = m.get(k) ?? { source: k, applied: 0, joined: 0 };
    r.applied++; if (c.actual_joining_date) r.joined++;
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => b.applied - a.applied);
}

/** Per HR: applicants received, first calls made, median hours to first call, joined, missed tasks. */
export function hrScorecard(src: ReportSource, p: Period) {
  return src.hrs.map((hr) => {
    const mine = src.candidates.filter((c) => c.assigned_hr === hr);
    const got = mine.filter((c) => inP(day(c.received_at), p));
    const hours = got.filter((c) => c.first_call_at).map((c) => (Date.parse(c.first_call_at!) - Date.parse(c.received_at)) / 3_600_000).filter((h) => h >= 0);
    return {
      hr,
      received: got.length,
      called: mine.filter((c) => inP(day(c.first_call_at), p)).length,
      hoursToFirstCall: median(hours.map((h) => Math.round(h))),
      joined: mine.filter((c) => inP(day(c.actual_joining_date), p)).length,
      missed: src.missed.filter((w) => w.hr === hr && inP(w.day, p)).length,
      overdueNow: src.overdue.filter((o) => o.hr === hr).length,
    };
  });
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------
export function staffNumbers(emps: REmployment[], p: Period) {
  const working = (d: string) => emps.filter((e) => e.joined_on <= d && (!e.left_on || e.left_on >= d)).length;
  const start = working(p.from), end = emps.filter((e) => e.joined_on <= p.to && (!e.left_on || e.left_on > p.to)).length;
  const joined = emps.filter((e) => inP(e.joined_on, p)).length;
  const left = emps.filter((e) => inP(e.left_on, p)).length;
  const avg = (start + end) / 2;
  return { workingNow: emps.filter((e) => !e.left_on).length, start, end, joined, left, attritionPct: avg ? Math.round((left / avg) * 1000) / 10 : null };
}

export function staffByStore(emps: REmployment[], p: Period, branches: RBranch[]) {
  return branches.map((b) => {
    const at = emps.filter((e) => currentStore(e) === b.id);
    const left = emps.filter((e) => inP(e.left_on, p) && storeOn(e, e.left_on!) === b.id).length;
    const working = at.filter((e) => !e.left_on).length;
    return { store: b.name, working, joined: at.filter((e) => inP(e.joined_on, p)).length, left, attritionPct: working + left ? Math.round((left / (working + left)) * 1000) / 10 : null };
  }).sort((a, b) => b.working - a.working);
}

const EXIT_WORDS: Record<string, string> = { resigned: "Resigned", absconded: "Left without information", terminated: "Terminated", retired: "Retired", other: "Other" };

/** Top reasons people left in the period (exit type, plus the reason HR wrote when there is one). */
export function exitReasons(emps: REmployment[], p: Period, top = 5) {
  const m = new Map<string, number>();
  for (const e of emps.filter((x) => inP(x.left_on, p))) {
    const r = e.exit_reason?.trim() ? e.exit_reason.trim() : EXIT_WORDS[e.exit_type ?? ""] ?? "Not recorded";
    m.set(r, (m.get(r) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([reason, n]) => ({ reason, n }));
}

// ---------------------------------------------------------------------------
// Work lists
// ---------------------------------------------------------------------------
export type TodoItem = { who: string; task: string; at: string | null; hr: string; store: string };

/** HR's list for a day: the same rule as "Today's work" (due that day or overdue, and the day-before reminders). */
export function todoFor(src: ReportSource, dayIso: string): TodoItem[] {
  const now = new Date(`${dayIso}T09:00:00+05:30`);
  const branches = new Map(src.branches.map((b) => [b.id, b]));
  return src.candidates
    .filter((c) => isTodaysWork(c, categorize(c), now))
    .map((c) => ({ who: firstName(c.name), task: c.next_action || "Follow-up", at: c.next_action_at, hr: c.assigned_hr, store: storeOfCandidate(c, branches) }))
    .sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
}

/** For a store: interviews and joinings on a day. */
export function storeDay(src: ReportSource, dayIso: string) {
  const interviews = src.candidates.filter((c) => day(c.interview_at) === dayIso || day(c.reschedule_at) === dayIso)
    .map((c) => ({ who: firstName(c.name), at: day(c.reschedule_at) === dayIso ? c.reschedule_at : c.interview_at }));
  const joinings = src.candidates.filter((c) => !c.actual_joining_date && (day(c.revised_joining_date) ?? day(c.expected_joining_date)) === dayIso)
    .map((c) => ({ who: firstName(c.name), post: c.designation ?? c.posts?.[0] ?? "" }));
  return { interviews, joinings };
}

/** Things waiting on someone (counts). */
export function waiting(src: ReportSource) {
  const cats = src.candidates.map((c) => ({ c, cat: categorize(c) }));
  return {
    ageReview: cats.filter((x) => x.cat.category === "age_review").length,
    adminApproval: src.candidates.filter((c) => c.pipeline_status === "Waiting for Admin Approval").length,
    salaryApproval: src.candidates.filter((c) => c.salary_status === "proposed").length,
    confirmations: src.candidates.filter((c) => c.confirmation_date && !c.confirmation_approved_at && !c.pipeline_status.startsWith("Left") && c.confirmation_date <= addDays(src.today, 7)).length,
    reapply: cats.filter((x) => x.cat.category === "reapply").length,
    storeDetails: cats.filter((x) => x.cat.category === "store_details_pending").length,
    payroll: cats.filter((x) => x.cat.category === "payroll_pending").length,
    manpowerToDecide: src.manpower.filter((m) => m.status === "requested").length,
    manpowerOpen: src.manpower.filter((m) => m.status === "approved").length,
    manpowerLate: src.manpower.filter((m) => m.status === "approved" && m.needed_by && m.needed_by < src.today && (m.hired ?? 0) < m.headcount).length,
    exitsOpen: src.exits.filter((x) => x.status === "raised" || x.status === "confirmed").length,
    exitInterviews: src.exits.filter((x) => (x.status === "raised" || x.status === "confirmed") && x.interview_status === "pending").length,
    appraisalsToApprove: src.appraisals.filter((a) => a.status === "proposed").length,
    overdue: src.overdue.length,
  };
}

// ---------------------------------------------------------------------------
// One-line summary on top of the page and the email
// ---------------------------------------------------------------------------
export function scopeName(src: ReportSource): string {
  if (src.me.role === "branch") return src.branches[0]?.name ?? "Your store";
  if (src.me.role === "hr") return src.branches.length === 1 ? src.branches[0].name : `Your ${src.branches.length} stores`;
  if (src.me.role === "viewer") return src.branches.length === 1 ? src.branches[0].name : `${src.branches.length} stores`;
  return "All stores";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const vs = (c: Change, what: string) => (c.diff === 0 ? `same as ${what}` : `${Math.abs(c.diff)} ${c.diff > 0 ? "more" : "fewer"} than ${what}`);

export function headline(src: ReportSource, p: Period): string {
  const now = hiringNumbers(src.candidates, p), before = hiringNumbers(src.candidates, previousPeriod(p));
  const where = scopeName(src);
  const when = p.label.toLowerCase();
  if (src.me.role === "branch") {
    const s = staffNumbers(src.employments, p);
    return `${where}, ${when}: ${plural(now.interviews, "interview")}, ${plural(now.joined, "person", "people")} joined, ${s.left} left. ${s.workingNow} working now.`;
  }
  return `${where}, ${when}: ${plural(now.applied, "applicant")} (${vs(change(now.applied, before.applied), p.compareLabel)}), `
    + `${plural(now.interviews, "interview")}, ${now.joined} joined (${vs(change(now.joined, before.joined), p.compareLabel)}).`;
}

export function compare(src: ReportSource, p: Period) {
  const a = hiringNumbers(src.candidates, p), b = hiringNumbers(src.candidates, previousPeriod(p));
  const sa = staffNumbers(src.employments, p), sb = staffNumbers(src.employments, previousPeriod(p));
  return {
    applied: change(a.applied, b.applied), interviews: change(a.interviews, b.interviews), joined: change(a.joined, b.joined),
    rejected: change(a.rejected, b.rejected), staffJoined: change(sa.joined, sb.joined), staffLeft: change(sa.left, sb.left),
  };
}
