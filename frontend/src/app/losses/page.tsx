import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, firstParam, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import { LossesClient, type LossesResponse } from "@/components/pages/LossesClient";

export const metadata: Metadata = {
  title: "Losses",
  description: "Diagnose why you lost games and jump straight to each decisive turning point.",
  alternates: { canonical: "/losses" },
};

export default async function LossesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const reason = firstParam(sp, "reason") || "all";
  const phase = firstParam(sp, "phase") || "all";

  const initialData = await fetchBackendServer<LossesResponse>(
    `/api/users/${encodeURIComponent(username)}/losses`,
    { speed: filters.speed, color: filters.color, days: filters.days, reason, phase, page: 1, pageSize: 20 }
  );

  return (
    <LossesClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
      initialReason={reason}
      initialPhase={phase}
    />
  );
}
