import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import type { OverviewResponse } from "@/lib/types";
import { OverviewClient } from "@/components/pages/OverviewClient";

export const metadata: Metadata = {
  title: "lichess.coach — Chess Game Review & Analytics",
  description: "Track your Lichess ratings, accuracy, phase breakdown, and top improvement areas.",
};

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const initialData = await fetchBackendServer<OverviewResponse>(
    `/api/users/${encodeURIComponent(username)}/overview`,
    { speed: filters.speed, color: filters.color, days: filters.days }
  );

  return (
    <OverviewClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
    />
  );
}
