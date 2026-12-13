// The daily report email (8 am and 9 pm IST). Counts and to-do lists with first names only: mobiles, salaries,
// reasons and documents stay inside the portal (varun's answer 4a, 12 Dec 2026).
import {
  addDays, compare, firstName, headline, hiringByStore, hiringNumbers, hrScorecard, periodFor, scopeName, staffByStore, staffNumbers, storeDay,
  storeOfCandidate, todoFor, waiting,
  type Change, type ReportSource,
} from "./reports";
import { formatDate, isoToIstDate } from "./dates";

export type Slot = "morning" | "evening";
export interface ReportEmail { subject: string; html: string; text: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
const time = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso)) : "";
const weekday = (d: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${d}T00:00:00Z`));
const arrow = (c: Change) => (c.diff === 0 ? "" : c.diff > 0 ? ` (▲${c.diff})` : ` (▼${-c.diff})`);

type Block = { title: string; lines: string[] };
const MAX_LIST = 25;

function list<T>(items: T[], line: (x: T) => string, empty: string): string[] {
  if (!items.length) return [empty];
  const out = items.slice(0, MAX_LIST).map(line);
  if (items.length > MAX_LIST) out.push(`…and ${items.length - MAX_LIST} more in the portal.`);
  return out;
}

export function buildReportEmail(src: ReportSource, slot: Slot, appUrl: string): ReportEmail {
  const role = src.me.role;
  const admin = role === "admin" || role === "superadmin";
  // Morning looks back at yesterday and ahead at today; evening looks at today and ahead at tomorrow.
  const p = periodFor(slot === "morning" ? "yesterday" : "today", src.today);
  const ahead = slot === "morning" ? src.today : addDays(src.today, 1);
  const aheadWord = slot === "morning" ? "Today" : "Tomorrow";
  const month = periodFor("month", src.today);
  const c = compare(src, p);
  const blocks: Block[] = [];

  if (role === "viewer") {
    // Report viewers (0045): counts only, no names, no HR work (answers 2c + 5b).
    blocks.push({ title: `${p.label} at a glance`, lines: [`New applicants: ${c.applied.now}${arrow(c.applied)}`, `Interviews: ${c.interviews.now}${arrow(c.interviews)}`,
      `Joined: ${c.joined.now}${arrow(c.joined)}`, `Not taken forward: ${c.rejected.now}`] });
    if (src.branches.length > 1) {
      const byId = new Map(src.branches.map((b) => [b.id, b]));
      const rows = src.branches.map((b) => ({ store: b.name, ...hiringNumbers(src.candidates.filter((x) => storeOfCandidate(x, byId) === b.name), p) }))
        .filter((r) => r.applied || r.interviews || r.joined);
      blocks.push({ title: `By store, ${p.label.toLowerCase()}`, lines: list(rows, (r) => `${r.store}: ${r.applied} applied, ${r.interviews} interviews, ${r.joined} joined`, "No activity.") });
    }
    const sm = staffNumbers(src.employments, month);
    blocks.push({ title: "Staff this month", lines: [`Working now: ${sm.workingNow}`, `Joined: ${sm.joined}`, `Left: ${sm.left}`, `Attrition: ${sm.attritionPct ?? 0}%`] });
    if (src.branches.length > 1) {
      blocks.push({ title: "Staff working now, by store", lines: staffByStore(src.employments, month, src.branches).map((r) => `${r.store}: ${r.working}`) });
    }
    return render(src, slot, appUrl, p, c, blocks);
  }

  const w = waiting(src);

  blocks.push({ title: `${p.label} at a glance`, lines: role === "branch"
    ? [`Interviews: ${c.interviews.now}${arrow(c.interviews)}`, `Joined: ${c.joined.now}`, `Staff who left: ${c.staffLeft.now}`]
    : [`New applicants: ${c.applied.now}${arrow(c.applied)}`, `Interviews: ${c.interviews.now}${arrow(c.interviews)}`,
       `Joined: ${c.joined.now}${arrow(c.joined)}`, `Not taken forward by us: ${c.rejected.now}`] });

  if (role === "branch") {
    const d = storeDay(src, ahead);
    blocks.push({ title: `${aheadWord}: interviews`, lines: list(d.interviews, (x) => `${x.who}${x.at ? `, ${time(x.at)}` : ""}`, "No interviews.") });
    blocks.push({ title: `${aheadWord}: joining`, lines: list(d.joinings, (x) => `${x.who}${x.post ? ` (${x.post})` : ""}`, "Nobody joining.") });
  } else if (role === "hr") {
    const todo = todoFor(src, ahead);
    blocks.push({ title: `${aheadWord}'s work (${todo.length})`, lines: list(todo, (x) => `${x.who}: ${x.task}${x.at && (isoToIstDate(x.at) ?? "") >= ahead ? `, ${time(x.at)}` : " (overdue)"} · ${x.store}`, "Nothing due.") });
    const missed = src.missed.filter((m) => m.day === addDays(src.today, -1)).length;
    blocks.push({ title: "Needs you", lines: [
      `Overdue now: ${w.overdue}`, ...(slot === "morning" ? [`Missed yesterday: ${missed}`] : []),
      `Age review: ${w.ageReview}`, `Confirmations due: ${w.confirmations}`, `Exit interviews to take: ${w.exitInterviews}`,
      `Payroll to complete: ${w.payroll}`,
    ] });
  } else {
    const todo = todoFor(src, ahead);
    const perHr = new Map<string, number>();
    todo.forEach((t) => perHr.set(t.hr, (perHr.get(t.hr) ?? 0) + 1));
    const card = hrScorecard(src, p);
    blocks.push({ title: `HR work ${aheadWord.toLowerCase()}`, lines: src.hrs.map((h) => {
      const s = card.find((x) => x.hr === h);
      return `${h}: ${perHr.get(h) ?? 0} tasks, ${s?.overdueNow ?? 0} overdue now${slot === "morning" ? `, ${s?.missed ?? 0} missed yesterday` : ""}`;
    }) });
    blocks.push({ title: "Waiting for admin", lines: [
      `Interview results to approve: ${w.adminApproval}`, `Salaries to approve: ${w.salaryApproval}`, `Appraisals to approve: ${w.appraisalsToApprove}`,
      `Manpower requests to decide: ${w.manpowerToDecide}`, `Re-apply folder: ${w.reapply}`,
    ] });
    const stores = hiringByStore(src.candidates, p, new Map(src.branches.map((b) => [b.id, b]))).filter((r) => r.applied || r.interviews || r.joined);
    blocks.push({ title: `By store, ${p.label.toLowerCase()}`, lines: list(stores, (r) => `${r.store}: ${r.applied} applied, ${r.interviews} interviews, ${r.joined} joined`, "No activity.") });
  }

  const s = staffNumbers(src.employments, month);
  blocks.push({ title: "Staff this month", lines: [
    `Working now: ${s.workingNow}`, `Joined: ${s.joined}`, `Left: ${s.left}`,
    ...(role === "branch" ? [] : [`Attrition: ${s.attritionPct ?? 0}%`]),
    `Open manpower requests: ${w.manpowerOpen}${w.manpowerLate ? ` (${w.manpowerLate} past needed-by date)` : ""}`,
    `Resignations in progress: ${w.exitsOpen}`,
  ] });

  return render(src, slot, appUrl, p, c, blocks);
}

function render(src: ReportSource, slot: Slot, appUrl: string, p: ReturnType<typeof periodFor>, c: ReturnType<typeof compare>, blocks: Block[]): ReportEmail {
  const who = firstName(src.me.full_name) || src.me.username;
  const scope = scopeName(src);
  const subject = `${scope} · ${weekday(src.today)} ${slot === "morning" ? "morning" : "evening"} report: ${c.applied.now} new, ${c.joined.now} joined`;
  const intro = headline(src, p);
  const link = `${appUrl.replace(/\/$/, "")}/reports`;
  const footer = "Internal to Balasanka Group. Please do not forward. Full names, mobile numbers and other details are only in the portal.";

  const text = [`Hello ${who},`, "", intro, "",
    ...blocks.flatMap((b) => [b.title.toUpperCase(), ...b.lines.map((l) => `- ${l}`), ""]),
    `Full report: ${link}`, "", footer, `Sent ${formatDate(src.today)} by the Balasanka HR portal.`].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;padding:16px">
<div style="background:#ffffff;border-radius:8px;padding:20px">
<p style="margin:0 0 4px;font-size:12px;color:#64748b">Balasanka HR portal · ${esc(scope)}</p>
<h1 style="margin:0 0 12px;font-size:18px">${slot === "morning" ? "Good morning" : "Good evening"}, ${esc(who)}</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;background:#f0f9ff;border-left:4px solid #0284c7;padding:10px">${esc(intro)}</p>
${blocks.map((b) => `<h2 style="margin:16px 0 6px;font-size:14px;color:#0c4a6e">${esc(b.title)}</h2>
<ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.6">${b.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`).join("\n")}
<p style="margin:20px 0 0"><a href="${esc(link)}" style="background:#0c4a6e;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px;display:inline-block">Open the full report</a></p>
</div>
<p style="font-size:11px;color:#64748b;margin:10px 4px">${esc(footer)}</p>
</div></body></html>`;

  return { subject, html, text };
}
