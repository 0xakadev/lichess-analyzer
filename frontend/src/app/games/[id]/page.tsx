import React from "react";
import type { Metadata } from "next";
import { fetchBackendServer } from "@/lib/server-api";
import type { GameDetailResponse } from "@/lib/types";
import { GameReviewClient } from "@/components/review/GameReviewClient";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const detail = await fetchBackendServer<GameDetailResponse>(`/api/games/${encodeURIComponent(id)}`);
  if (!detail) {
    return { title: `Game ${id}` };
  }
  const white = detail.meta.whitePlayer?.user?.name ?? "White";
  const black = detail.meta.blackPlayer?.user?.name ?? "Black";
  const opening = detail.meta.opening_name ? ` — ${detail.meta.opening_name}` : "";
  return {
    title: `${white} vs ${black}${opening}`,
    description: `Move-by-move review of ${white} vs ${black} (${detail.meta.speed}).`,
    openGraph: {
      title: `${white} vs ${black}${opening}`,
      description: `Move-by-move review of ${white} vs ${black} (${detail.meta.speed}).`,
    },
  };
}

export default async function GameDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ply?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const initialPly = sp.ply !== undefined ? parseInt(sp.ply, 10) : null;
  const initialData = await fetchBackendServer<GameDetailResponse>(`/api/games/${encodeURIComponent(id)}`);

  return (
    <GameReviewClient
      gameId={id}
      initialPly={initialPly !== null && !Number.isNaN(initialPly) ? initialPly : null}
      initialData={initialData}
    />
  );
}
