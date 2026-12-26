import type { MetadataRoute } from "next";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const routes = [
    { path: "/", priority: 1.0 },
    { path: "/analysis", priority: 0.9 },
    { path: "/games", priority: 0.85 },
    { path: "/reports", priority: 0.75 },
    { path: "/losses", priority: 0.75 },
    { path: "/patterns", priority: 0.75 },
    { path: "/openings", priority: 0.75 },
    { path: "/trades", priority: 0.7 },
  ];

  return routes.map((r) => ({
    url: `${SITE_URL}${r.path}`,
    lastModified: now,
    changeFrequency: "daily",
    priority: r.priority,
  }));
}
