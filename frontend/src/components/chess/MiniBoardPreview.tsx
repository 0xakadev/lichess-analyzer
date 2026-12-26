"use client";

import React from "react";
import { ChessBoard, type BoardArrow } from "./ChessBoard";

export function MiniBoardPreview({
  fen,
  orientation = "white",
  arrows = [],
  lastMove = null,
  size = 128,
}: {
  fen: string;
  orientation?: "white" | "black";
  arrows?: BoardArrow[];
  lastMove?: [string, string] | null;
  size?: number;
}) {
  return (
    <div style={{ width: size, height: size }} className="shrink-0">
      <ChessBoard
        fen={fen}
        orientation={orientation}
        arrows={arrows}
        lastMove={lastMove}
        viewOnly
        coordinates={false}
      />
    </div>
  );
}
