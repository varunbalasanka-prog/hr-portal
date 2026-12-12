import { createClient } from "@/lib/supabase/server";
import { PrintButton } from "./print-button";

/**
 * Letters can be printed (or saved as PDF) only by HR and admins who are signed in (varun's answer 8a, 12 Dec 2026).
 * Everyone else sees no button, and the browser's own Print shows a blank page.
 */
export async function StaffPrintButton() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: p } = user ? await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle() : { data: null };
  if (p && ["hr", "admin", "superadmin"].includes(p.role)) return <PrintButton />;
  return <NoPrint />;
}

/** Blanks the page when printed. Screenshots and phone photos can't be stopped by any website. */
export function NoPrint() {
  return <style>{"@media print { body { display: none !important; } }"}</style>;
}
