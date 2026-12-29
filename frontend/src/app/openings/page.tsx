import React from "react";
import type { Metadata } from "next";
import { buildServerFilterParams, fetchBackendServer, firstParam, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import { OpeningsClient, type OpeningsResponse } from "@/components/pages/OpeningsClient";

export const metadata: Metadata = {
  title: "Openings",
  description: "Explore your opening move tree, win rates, recurring leaks, and castling habits.",
  alternates: { canonical: "/openings" },
};

export default async function OpeningsPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const { username, filters } = await resolveServerContext(sp);
  const rawSide = firstParam(sp, "side");
  const initialSide: "white" | "black" = rawSide === "black" ? "black" : "white";
  const initialEco = firstParam(sp, "eco") || null;

  const initialData = await fetchBackendServer<OpeningsResponse>(
    `/api/users/${encodeURIComponent(username)}/openings`,
    buildServerFilterParams(filters, { side: initialSide })
  );

  return (
    <OpeningsClient
      initialData={initialData}
      initialUsername={username}
      initialFilters={filters}
      initialSide={initialSide}
      initialEco={initialEco}
    />
  );
}
