import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PREFIXES = ["/login", "/onboard", "/details/", "/letters", "/api/sync-sheet", "/api/cleanup", "/api/report-emails", "/api/digilocker", "/apply", "/j/", "/privacy", "/careers", "/robots.txt", "/sitemap.xml", "/llms.txt", "/indexnow-", "/jobs/", "/group"];
// Candidate pages and crons never need a staff session, so skip the Supabase round trip there.
const NO_SESSION = ["/onboard", "/details/", "/letters", "/api/cron", "/api/cleanup", "/api/report-emails", "/api/sync-sheet", "/api/digilocker", "/apply", "/j/", "/privacy", "/careers", "/robots.txt", "/sitemap.xml", "/llms.txt", "/indexnow-", "/jobs/", "/group"];
// The company site domain: its pages are served from /group; anything else belongs to the HR site.
const GROUP_HOSTS = ["balasanka.in", "www.balasanka.in"];
const GROUP_PAGE = /^\/(jewellery|watches-and-eyewear|two-wheelers|dhal-and-tamarind|about|contact|showrooms(\/[a-z0-9-]+)?|blog(\/[a-z0-9-]+)?)\/?$/;

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const host = (request.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  if (GROUP_HOSTS.includes(host)) {
    if (path.startsWith("/_vercel") || path.startsWith("/_next")) return NextResponse.next();
    if (path === "/") return NextResponse.rewrite(new URL("/group", request.url));
    if (GROUP_PAGE.test(path)) return NextResponse.rewrite(new URL(`/group${path.replace(/\/$/, "")}`, request.url));
    if (path === "/robots.txt") {
      return new NextResponse("User-agent: *\nAllow: /\n\nSitemap: https://balasanka.in/sitemap.xml\n", { headers: { "content-type": "text/plain" } });
    }
    if (path === "/sitemap.xml") return NextResponse.rewrite(new URL("/group/sitemap.xml", request.url));
    if (path === "/llms.txt") return NextResponse.rewrite(new URL("/group/llms.txt", request.url));
    // IndexNow's key file must sit on each site it pings for.
    if (path.startsWith("/indexnow-")) return NextResponse.next();
    return NextResponse.redirect(new URL(`${path}${request.nextUrl.search}`, "https://hr.balasanka.in"), 308);
  }
  // In production the company pages have one address, on balasanka.in.
  if (path.startsWith("/group") && process.env.VERCEL_ENV === "production") {
    return NextResponse.redirect(new URL(path.replace(/^\/group/, "") || "/", "https://balasanka.in"), 308);
  }
  if (NO_SESSION.some((p) => path.startsWith(p))) return NextResponse.next();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();
  const isPublic = path === "/" ? false : PUBLIC_PREFIXES.some((p) => path.startsWith(p));
  if (!user && path === "/") {
    // Visitors (and search engines) opening the bare domain see the jobs at "/" itself, with no redirect,
    // so Google can read the home page's WebSite name ("Balasanka Group") for the site name in results.
    const url = request.nextUrl.clone();
    url.pathname = "/careers";
    return NextResponse.rewrite(url);
  }
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|balasanka_logo.png|icon-192.png|icon-512.png|sw.js|manifest.webmanifest).*)"],
};
