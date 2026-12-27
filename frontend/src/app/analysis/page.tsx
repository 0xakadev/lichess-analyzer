import type { Metadata } from "next";
import { firstParam, type RawSearchParams } from "@/lib/server-api";
import { AnalysisBoardClient } from "@/components/analysis/AnalysisBoardClient";

export const metadata: Metadata = {
  title: "Analysis Board",
  description: "MultiPV Stockfish analysis board with branching variations, threat mode, and opening book.",
  alternates: { canonical: "/analysis" },
};

export default async function AnalysisPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const fen = firstParam(sp, "fen");
  const pgn = firstParam(sp, "pgn");
  const orientRaw = firstParam(sp, "orientation");
  const orientation: "white" | "black" = orientRaw === "black" ? "black" : "white";

  return (
    <AnalysisBoardClient
      initialFen={fen}
      initialPgn={pgn}
      initialOrientation={orientation}
    />
  );
}
