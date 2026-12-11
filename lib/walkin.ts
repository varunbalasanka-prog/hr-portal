import { localInputToIso, todayIst } from "./dates";
import { latestDate, normalizeMobile } from "./apply-questions";

export { normalizeMobile };


/** "15,000", "₹ 15000", "15000.00" -> 15000. Empty -> 0. Anything else -> null (so it's never silently dropped). */
export function parseRupees(raw: string | undefined): number | null {
  const v = (raw ?? "").replace(/[₹,\s]|rs\.?/gi, "");
  if (!v) return 0;
  return /^\d+(\.\d{1,2})?$/.test(v) ? Number(v) : null;
}

const addDays = (ymd: string, days: number) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);

export interface WalkinFields {
  name: string;
  mobile: string;
  dateOfBirth?: string;
  post: string;
  interviewAt?: string;
}

/** The apply page's date-of-birth question: walk-ins save under the same label and follow the same minimum age.
 *  `warnAge`: the admin's upper age limit. Under `minAge` or over `warnAge`, the person waits in HR's Age review. */
export type DobRule = { label: string; minAge: number | null; warnAge: number | null };
/** Upper age limit used until an admin sets one (app_settings 'walkin_warn_age', for walk-ins and online); 0 there switches it off. */
export const DEFAULT_WARN_AGE: number | null = 40;
export const DEFAULT_DOB: DobRule = { label: "Date of birth", minAge: 18, warnAge: DEFAULT_WARN_AGE };

/** Completed years on `today` (both YYYY-MM-DD). */
export function ageOn(dob: string, today: string): number {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

/** Outside the age range: under the minimum or over the admin's upper limit. Such people are saved but wait in the
 *  HR "Age review" list until HR allows or rejects them. */
export type AgeReview = "under" | "over";
export function ageReviewFor(age: number | null, rule: Pick<DobRule, "minAge" | "warnAge">): AgeReview | null {
  if (age === null || !Number.isFinite(age)) return null;
  if (rule.minAge && age < rule.minAge) return "under";
  if (rule.warnAge && age > rule.warnAge) return "over";
  return null;
}

/** "Age 47, over the upper limit of 40." / "Age 16, under the minimum of 18." */
export function ageReviewNote(age: number, review: AgeReview, rule: Pick<DobRule, "minAge" | "warnAge">): string {
  return review === "under" ? `Age ${age}, under the minimum of ${rule.minAge}.` : `Age ${age}, over the upper limit of ${rule.warnAge}.`;
}

/** The same note for a candidate already in review. */
export const ageReviewLabel = (c: { age_review: AgeReview | null; age_at_apply: number | null }) =>
  c.age_review === "under" ? `Age review: under age${c.age_at_apply !== null ? ` (${c.age_at_apply})` : ""}`
    : `Age review: over age${c.age_at_apply !== null ? ` (${c.age_at_apply})` : ""}`;

/** An admin's typed upper age limit: a whole number from 18 to 80, or blank for no warning. */
export function cleanWarnAge(raw: string): number | null | undefined {
  const v = raw.trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 18 && n <= 80 ? n : undefined;
}

export type WalkinCheck =
  | { error: string }
  | { error?: undefined; name: string; mobile: string; dob: string; age: number; ageReview: AgeReview | null; post: string; interviewAt: string };

/** Every rule the walk-in form needs, in one place so the browser and the server say the same thing.
 *  Every walk-in goes through an interview; there is no direct joining. */
export function checkWalkin(f: WalkinFields, dobRule: DobRule = DEFAULT_DOB, now: Date = new Date()): WalkinCheck {
  const name = f.name.trim().replace(/\s+/g, " ");
  if (name.replace(/[^\p{L}]/gu, "").length < 2) return { error: "Enter the applicant's name." };
  const mobile = normalizeMobile(f.mobile);
  if (!mobile) return { error: "Enter a valid 10-digit mobile number (starting with 6, 7, 8 or 9)." };
  const today = todayIst(now);
  const dob = (f.dateOfBirth ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return { error: "Enter the date of birth." };
  if (dob < latestDate(100, today) || dob > today) return { error: "The date of birth doesn't look right. Check the year." };
  // Under the minimum or over the upper limit: saved, but HR decides in Age review before the interview.
  const age = ageOn(dob, today);
  const ageReview = ageReviewFor(age, dobRule);
  const post = f.post.trim().replace(/\s+/g, " ");
  if (!post) return { error: "Enter the post they are applying for." };

  const at = localInputToIso(f.interviewAt);
  if (!at) return { error: "Enter the interview date and time." };
  const day = todayIst(new Date(at));
  if (day < today) return { error: "The interview date is in the past. Check the date." };
  if (day > addDays(today, 60)) return { error: "The interview date is more than 2 months away. Check the date." };
  return { name, mobile, dob, age, ageReview, post, interviewAt: at };
}
