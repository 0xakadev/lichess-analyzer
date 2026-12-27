import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer, resolveServerContext, type RawSearchParams } from "@/lib/server-api";
import type { OverviewResponse } from "@/lib/types";
import { OverviewClient } from "@/components/pages/OverviewClient";

export const metadata: Metadata = {
  title: "lichess.coach — Chess Game Review & Analytics",
  description: "Track your Lichess ratings, accuracy, phase breakdown, and top improvement areas.",
  alternates: { canonical: "/" },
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

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "lichess.coach",
    url: siteUrl,
    applicationCategory: "GameApplication",
    operatingSystem: "Web",
    description:
      "Analyze Lichess games with Stockfish WASM review, CAPS2 accuracy, MultiPV analysis board, opening explorer, and tactical drills.",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <OverviewClient
        initialData={initialData}
        initialUsername={username}
        initialFilters={filters}
      />
    </>
  );
}
