import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, firstParam, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import type { SpeedFilter } from "@/lib/types";
import { ReportsClient, type ReportsResponse } from "@/components/pages/ReportsClient";

export const metadata: Metadata = {
  title: "Reports",
  description: "Compare Bullet, Blitz, Rapid, and Classical performance, tilt, color splits, and hourly form.",
  alternates: { canonical: "/reports" },
};

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const rawSpeed = firstParam(sp, "speed");
  const initialSpeedParam: SpeedFilter | undefined =
    rawSpeed === "bullet" || rawSpeed === "blitz" || rawSpeed === "rapid" || rawSpeed === "classical"
      ? rawSpeed
      : undefined;

  const initialData = await fetchBackendServer<ReportsResponse>(
    `/api/users/${encodeURIComponent(username)}/reports`,
    { speed: filters.speed, color: filters.color, days: filters.days }
  );

  return (
    <ReportsClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
      initialSpeedParam={initialSpeedParam}
    />
  );
}
