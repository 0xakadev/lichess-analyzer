import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, firstParam, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import { TradesClient, type TradesResponse } from "@/components/pages/TradesClient";

export const metadata: Metadata = {
  title: "Trades",
  description: "Analyze piece exchanges, queen trades, and missed simplifications in your games.",
  alternates: { canonical: "/trades" },
};

export default async function TradesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const initialType = firstParam(sp, "type") || "all";
  const initialQuality = firstParam(sp, "quality") || "bad_or_blunder";

  const initialData = await fetchBackendServer<TradesResponse>(
    `/api/users/${encodeURIComponent(username)}/trades`,
    {
      speed: filters.speed,
      color: filters.color,
      days: filters.days,
      type: initialType,
      quality: initialQuality,
      page: 1,
      pageSize: 15,
    }
  );

  return (
    <TradesClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
      initialType={initialType}
      initialQuality={initialQuality}
    />
  );
}
