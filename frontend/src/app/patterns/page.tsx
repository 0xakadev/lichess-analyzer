import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, firstParam, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import { PatternsClient, type PatternsResponse } from "@/components/pages/PatternsClient";

export const metadata: Metadata = {
  title: "Patterns",
  description: "Spot recurring mistakes, missed tactics, and drill puzzles from your own games.",
  alternates: { canonical: "/patterns" },
};

export default async function PatternsPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const rawTab = firstParam(sp, "tab");
  const initialTab = rawTab === "drills" || rawTab === "missed" ? rawTab : "mistakes";
  const initialType = firstParam(sp, "type") || null;

  const initialData = await fetchBackendServer<PatternsResponse>(
    `/api/users/${encodeURIComponent(username)}/patterns`,
    { speed: filters.speed, color: filters.color, days: filters.days }
  );

  return (
    <PatternsClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
      initialTab={initialTab}
      initialType={initialType}
    />
  );
}
