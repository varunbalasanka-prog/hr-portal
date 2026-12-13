import { isAdminRole, type Role } from "./types";
import type { IconName } from "@/components/icons";

export type NavItem = { key: string; label: string; icon: IconName; count?: number; alert?: boolean; href?: string; external?: boolean };
export type NavSection = { title: string; items: NavItem[] };
export type NavCounts = Partial<Record<"today" | "reminders" | "sms" | "confirmations" | "approvals" | "followup" | "onboarding" | "completed" | "rejected" | "talent" | "reapply" | "age_review", number>>;

/** The same menu on every staff page. Dashboard lists are links to /dashboard?list=…, so they work from Reports or Admin too. */
export function staffSections(role: Role, counts: NavCounts = {}): NavSection[] {
  // Report viewers (0045) have Reports and nothing else.
  if (role === "viewer") return [{ title: "Reports", items: [{ key: "reports", label: "Reports", icon: "chart", href: "/reports" }] }];
  const admin = isAdminRole(role);
  const store = role === "branch";
  const item = (key: keyof NavCounts, label: string, icon: IconName, alert = false): NavItem =>
    ({ key, label, icon, count: counts[key], alert: alert && (counts[key] ?? 0) > 0, href: `/dashboard?list=${key}` });
  return [
    { title: "My work", items: [
      item("today", "Today's work", "today", true),
      item("reminders", "Tomorrow's reminders", "alarm"),
      ...(store ? [] : [item("age_review", "Age review", "badge", true), item("sms", "SMS to send", "message", true), item("confirmations", "Confirmations to approve", "check", true)]),
      ...(admin ? [item("approvals", "Waiting for approval", "badge", true)] : []),
    ] },
    { title: "Candidates", items: [
      item("followup", "In follow-up", "users"),
      item("onboarding", "Onboarding", "clipboard", store),
      item("completed", "Completed", "check"),
      item("rejected", "Rejected / dropped", "xcircle"),
      ...(store ? [] : [item("talent", "Talent pool", "star")]),
      ...(admin ? [item("reapply", "Re-Apply folder", "refresh", true)] : []),
    ] },
    { title: "More", items: [
      { key: "staff", label: "Staff", icon: "briefcase", href: "/staff" },
      { key: "manpower", label: "Manpower requests", icon: "store", href: "/manpower" },
      { key: "reports", label: "Reports", icon: "chart", href: "/reports" },
      ...(admin ? [
        { key: "posters", label: "Hiring posters (QR)", icon: "file", href: "/careers/poster" } as NavItem,
        { key: "admin", label: "Admin settings", icon: "settings", href: "/admin" } as NavItem,
      ] : []),
      ...(role === "superadmin" ? [{ key: "website", label: "Website (balasanka.in)", icon: "file", href: "/website" } as NavItem] : []),
    ] },
  ];
}

