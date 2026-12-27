import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import { GamesClient, type GamesResponse } from "@/components/pages/GamesClient";

export const metadata: Metadata = {
  title: "Games",
  description: "Browse, filter, and open any Lichess game for move-by-move Stockfish review.",
  alternates: { canonical: "/games" },
};

export default async function GamesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const initialData = await fetchBackendServer<GamesResponse>(
    `/api/users/${encodeURIComponent(username)}/games`,
    { speed: filters.speed, color: filters.color, days: filters.days, page: 1, pageSize: 25 }
  );

  return (
    <GamesClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
    />
  );
}
