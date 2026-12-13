import { describe, expect, it } from "vitest";
import {
  exitReasons, firstName, funnel, headline, hiringNumbers, maskMobile, periodFor, previousPeriod, staffByStore, staffNumbers, todoFor,
  type REmployment, type ReportSource,
} from "../lib/reports";
import { buildReportEmail } from "../lib/report-email";
import type { Candidate } from "../lib/types";

const TODAY = "2026-12-12"; // a Saturday

const cand = (o: Partial<Candidate>): Candidate => ({
  id: Math.random().toString(36).slice(2), source: "online", name: "S Priya", mobile: "9876543210", posts: ["Sales"], applied_locations: ["Tanishq - Theni"],
  branch_id: "t", assigned_hr: "lithiga", received_at: "2026-12-11T05:00:00Z", pipeline_status: "Follow-up Not Started", reapply_review: false,
  age_review: null, talent_tags: [], talent_pool: false, ...o,
} as Candidate);

const emp = (o: Partial<REmployment>): REmployment => ({
  id: Math.random().toString(36).slice(2), name: "Ravi", joined_on: "2025-01-01", left_on: null, exit_type: null, exit_reason: null,
  positions: [{ branch_id: "t", designation: "Sales", from: "2025-01-01", to: null, change: "joined" }], ...o,
});

const source = (o: Partial<ReportSource> = {}): ReportSource => ({
  me: { id: "u", username: "lithiga", full_name: "Lithiga R", role: "hr", branch_id: null, email: "l@example.com" },
  today: TODAY, generated_at: `${TODAY}T03:00:00Z`,
  branches: [{ id: "t", name: "Tanishq - Theni", division: null, hr: "lithiga" }, { id: "a", name: "Akshaya Velli - Theni", division: null, hr: "lithiga" }],
  hrs: ["lithiga"], candidates: [], employments: [], exits: [], appraisals: [], manpower: [], missed: [], overdue: [], ...o,
});

describe("periods", () => {
  it("this week starts on Monday", () => expect(periodFor("week", TODAY)).toMatchObject({ from: "2026-12-07", to: TODAY }));
  it("this month compares with the same days of last month", () => {
    expect(previousPeriod(periodFor("month", TODAY))).toMatchObject({ from: "2026-11-01", to: "2026-11-12" });
  });
  it("last month compares with the month before, whatever its length", () => {
    const p = periodFor("last_month", "2026-03-15");
    expect(p).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(previousPeriod(p)).toMatchObject({ from: "2026-01-01", to: "2026-01-31" });
  });
  it("yesterday compares with the day before", () => expect(previousPeriod(periodFor("yesterday", TODAY))).toMatchObject({ from: "2026-12-10", to: "2026-12-10" }));
  it("same-month edge: 31 March compares with 28 Feb", () => expect(previousPeriod(periodFor("month", "2026-03-31")).to).toBe("2026-02-28"));
});

describe("helpers", () => {
  it("masks mobiles", () => expect(maskMobile("9876543210")).toBe("98xxxxxx10"));
  it("first names skip initials", () => {
    expect(firstName("S. PRIYA")).toBe("Priya");
    expect(firstName("V Nithin Kumar")).toBe("Nithin");
    expect(firstName("Ra")).toBe("Ra");
  });
});

describe("hiring numbers", () => {
  it("counts events by IST day", () => {
    const cs = [
      cand({ received_at: "2026-12-10T19:00:00Z" }), // 11 Dec 00:30 IST
      cand({ received_at: "2026-12-11T10:00:00Z", source: "walkin", interview_at: "2026-12-11T06:00:00Z", actual_joining_date: "2026-12-11" }),
      cand({ received_at: "2026-11-01T10:00:00Z", rejected_at: "2026-12-11T08:00:00Z" }),
    ];
    expect(hiringNumbers(cs, periodFor("yesterday", TODAY))).toEqual({ applied: 2, walkins: 1, online: 1, interviews: 1, joined: 1, rejected: 1 });
  });
  it("funnel counts people who went further at every earlier step", () => {
    const f = funnel([cand({ actual_joining_date: "2026-12-11" }), cand({})], periodFor("yesterday", TODAY));
    expect(f.steps.map((s) => s.n)).toEqual([2, 1, 1, 1, 1]);
    expect(f.medianDaysToJoin).toBe(0);
  });
});

describe("staff numbers", () => {
  const emps = [
    emp({}), emp({}),
    emp({ joined_on: "2026-12-02", positions: [{ branch_id: "a", designation: null, from: "2026-12-02", to: null, change: "joined" }] }),
    emp({ left_on: "2026-12-05", exit_type: "resigned", exit_reason: "Higher studies" }),
    emp({ left_on: "2026-12-06", exit_type: "absconded" }),
  ];
  it("counts joiners, leavers and attrition", () => {
    const s = staffNumbers(emps, periodFor("month", TODAY));
    expect(s).toMatchObject({ workingNow: 3, joined: 1, left: 2, start: 4, end: 3 });
    expect(s.attritionPct).toBe(57.1);
  });
  it("per store", () => {
    const rows = staffByStore(emps, periodFor("month", TODAY), source().branches);
    expect(rows.find((r) => r.store === "Tanishq - Theni")).toMatchObject({ working: 2, left: 2 });
    expect(rows.find((r) => r.store === "Akshaya Velli - Theni")).toMatchObject({ working: 1, joined: 1 });
  });
  it("exit reasons use HR's words, else the exit type", () => {
    expect(exitReasons(emps, periodFor("month", TODAY))).toEqual(expect.arrayContaining([{ reason: "Higher studies", n: 1 }, { reason: "Left without information", n: 1 }]));
  });
});

describe("today's work and email", () => {
  const src = source({
    candidates: [
      cand({ name: "K Meena", mobile: "9000000001", next_action: "Call back", next_action_at: `${TODAY}T05:30:00Z`, pipeline_status: "Follow-up Unreachable" }),
      cand({ name: "Arun", next_action_at: "2026-12-20T05:30:00Z", pipeline_status: "Follow-up Unreachable" }),
    ],
  });
  it("lists today's and overdue tasks only", () => {
    expect(todoFor(src, TODAY).map((t) => t.who)).toEqual(["Meena"]);
  });
  it("the email has first names but never mobiles", () => {
    const m = buildReportEmail(src, "morning", "https://hr.balasanka.in");
    expect(m.text).toContain("Meena: Call back");
    expect(m.text).not.toContain("9000000001");
    expect(m.html).not.toContain("9000000001");
    expect(m.html).not.toContain("K Meena");
    expect(m.subject).toContain("morning report");
    expect(m.text).toContain("https://hr.balasanka.in/reports");
  });
  it("store emails show interviews, not HR work", () => {
    const store = source({ me: { ...src.me, role: "branch", username: "tanishq - theni", branch_id: "t" }, branches: [src.branches[0]],
      candidates: [cand({ name: "Divya", interview_at: `${TODAY}T05:30:00Z`, pipeline_status: "Interview Scheduled" })] });
    const m = buildReportEmail(store, "morning", "https://hr.balasanka.in");
    expect(m.text).toContain("TODAY: INTERVIEWS");
    expect(m.text).toContain("Divya, 11:00 am");
    expect(m.text).not.toContain("Attrition");
    expect(headline(store, periodFor("today", TODAY))).toMatch(/^Tanishq - Theni, today: 1 interview/);
  });
  it("escapes names in the HTML", () => {
    const m = buildReportEmail(source({ candidates: [cand({ name: "<b>Evil</b>", next_action_at: `${TODAY}T05:30:00Z`, pipeline_status: "Follow-up Unreachable" })] }), "morning", "x");
    expect(m.html).not.toContain("<b>Evil");
  });
});

describe("report viewer (0045)", () => {
  // What report_source() sends a viewer: no names, mobiles, HR or work lists.
  const bare = (o: Partial<Candidate>) => ({ id: Math.random().toString(36).slice(2), branch_id: "t", applied_locations: ["Tanishq - Theni"], source: "online",
    received_at: "2026-12-11T05:00:00Z", interview_at: null, actual_joining_date: null, rejected_at: null, ...o } as unknown as Candidate);
  const viewer = () => source({
    me: { id: "v", username: "auditor", full_name: "K Ramesh", role: "viewer", branch_id: null, email: "r@example.com" },
    hrs: [], branches: [{ id: "t", name: "Tanishq - Theni", division: null, hr: "" }, { id: "a", name: "Akshaya Velli - Theni", division: null, hr: "" }],
    candidates: [bare({}), bare({ branch_id: "a", actual_joining_date: "2026-12-11" })],
    employments: [emp({ name: null as unknown as string })],
  });
  it("email works on the bare data and has counts, no names", () => {
    const e = buildReportEmail(viewer(), "morning", "https://hr.example");
    expect(e.subject).toContain("2 stores");
    expect(e.text).toContain("New applicants: 2");
    expect(e.text).toContain("Tanishq - Theni: 1 applied");
    expect(e.text).not.toMatch(/Priya|Ravi|lithiga|Needs you|Waiting for admin/);
  });
  it("headline names the stores", () => expect(headline(viewer(), periodFor("yesterday", TODAY))).toMatch(/^2 stores, yesterday: 2 applicants/));
});
