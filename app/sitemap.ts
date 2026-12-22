import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/careers";
import { jobLastModified, jobPath, loadJobs } from "@/lib/jobs";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const jobs = await loadJobs().catch(() => null);
  // Only real pages: the per-branch /apply?branch= forms are near-copies of /apply, and llms.txt is not a web page,
  // so listing them made the sitemap look low-value to Google.
  return [
    { url: `${base}/`, changeFrequency: "daily", priority: 1 },
    { url: `${base}/apply`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    // One page per open job; lastmod moves when its closing date, salary or role text changes.
    ...(jobs ?? []).map((j) => ({ url: `${base}${jobPath(j)}`, lastModified: jobLastModified(j), changeFrequency: "weekly" as const, priority: 0.8 })),
  ];
}
