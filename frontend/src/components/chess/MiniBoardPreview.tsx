"use client";

import React, { useMemo } from "react";
import { useSettings } from "@/lib/context";
import type { BoardArrow } from "./ChessBoard";

const THEME_COLORS: Record<string, { light: string; dark: string }> = {
  chesscom: { light: "#eeeed2", dark: "#769656" },
  walnut: { light: "#f0d9b5", dark: "#b58863" },
  slate: { light: "#dee3e6", dark: "#8ca2ad" },
  ocean: { light: "#e8edf9", dark: "#7b9eb8" },
  midnight: { light: "#d4d4d8", dark: "#52525b" },
};

const BRUSH_COLORS: Record<string, string> = {
  green: "rgba(34, 164, 71, 0.85)",
  red: "rgba(239, 68, 68, 0.85)",
  blue: "rgba(59, 130, 246, 0.85)",
  yellow: "rgba(234, 179, 8, 0.85)",
  paleGreen: "rgba(34, 164, 71, 0.5)",
  paleBlue: "rgba(59, 130, 246, 0.5)",
};

const PIECE_CODE: Record<string, string> = {
  P: "wP",
  N: "wN",
  B: "wB",
  R: "wR",
  Q: "wQ",
  K: "wK",
  p: "bP",
  n: "bN",
  b: "bB",
  r: "bR",
  q: "bQ",
  k: "bK",
};

function parseFenBoard(fen: string): (string | null)[][] {
  const boardPart = (fen || "").split(" ")[0] || "";
  const ranks = boardPart.split("/");
  const grid: (string | null)[][] = [];
  for (let r = 0; r < 8; r++) {
    const row: (string | null)[] = [];
    const line = ranks[r] || "";
    for (let i = 0; i < line.length && row.length < 8; i++) {
      const ch = line[i];
      if (ch >= "1" && ch <= "8") {
        const empty = Number(ch);
        for (let k = 0; k < empty && row.length < 8; k++) row.push(null);
      } else {
        row.push(PIECE_CODE[ch] ?? null);
      }
    }
    while (row.length < 8) row.push(null);
    grid.push(row);
  }
  return grid;
}

function sqCenter(sq: string, orientation: "white" | "black"): { x: number; y: number } | null {
  if (!sq || sq.length < 2) return null;
  const file = sq.charCodeAt(0) - 97;
  const rank = parseInt(sq[1], 10) - 1;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  const col = orientation === "white" ? file : 7 - file;
  const row = orientation === "white" ? 7 - rank : rank;
  return { x: col * 12.5 + 6.25, y: row * 12.5 + 6.25 };
}

function MiniBoardPreviewInner({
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
  const { settings } = useSettings();
  const colors = THEME_COLORS[settings.boardTheme] ?? THEME_COLORS.chesscom;

  const grid = useMemo(() => parseFenBoard(fen), [fen]);
  const lastMoveSet = useMemo(() => {
    const s = new Set<string>();
    if (lastMove) {
      s.add(lastMove[0]);
      s.add(lastMove[1]);
    }
    return s;
  }, [lastMove]);

  const arrowLines = useMemo(() => {
    return arrows
      .map((a, idx) => {
        const from = sqCenter(a.orig, orientation);
        const to = sqCenter(a.dest, orientation);
        if (!from || !to) return null;
        return {
          key: `${a.orig}-${a.dest}-${idx}`,
          x1: from.x,
          y1: from.y,
          x2: to.x,
          y2: to.y,
          color: BRUSH_COLORS[a.brush ?? "green"] ?? BRUSH_COLORS.green,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [arrows, orientation]);

  return (
    <div
      style={{ width: size, height: size }}
      className="relative shrink-0 rounded-[4px] overflow-hidden border border-black/15 dark:border-white/15 select-none"
      aria-hidden="true"
    >
      <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
        {Array.from({ length: 64 }, (_, idx) => {
          const displayRow = Math.floor(idx / 8);
          const displayCol = idx % 8;
          const boardRow = orientation === "white" ? displayRow : 7 - displayRow;
          const boardCol = orientation === "white" ? displayCol : 7 - displayCol;
          const isLight = (boardRow + boardCol) % 2 === 0;
          const sqName = `${String.fromCharCode(97 + boardCol)}${8 - boardRow}`;
          const isLast = lastMoveSet.has(sqName);
          const piece = grid[boardRow]?.[boardCol] ?? null;

          return (
            <div
              key={idx}
              className="relative w-full h-full"
              style={{ backgroundColor: isLight ? colors.light : colors.dark }}
            >
              {isLast && <div className="absolute inset-0 bg-yellow-400/40" />}
              {piece && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={`/pieces/staunty/${piece}.svg`}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="relative w-full h-full object-contain pointer-events-none"
                />
              )}
            </div>
          );
        })}
      </div>

      {arrowLines.length > 0 && (
        <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full pointer-events-none">
          <defs>
            {arrowLines.map((a) => (
              <marker
                key={`m-${a.key}`}
                id={`mini-arrow-${a.key}`}
                markerWidth="4"
                markerHeight="4"
                refX="2.5"
                refY="2"
                orient="auto"
              >
                <polygon points="0 0, 4 2, 0 4" fill={a.color} />
              </marker>
            ))}
          </defs>
          {arrowLines.map((a) => (
            <line
              key={a.key}
              x1={a.x1}
              y1={a.y1}
              x2={a.x2}
              y2={a.y2}
              stroke={a.color}
              strokeWidth="2.4"
              strokeLinecap="round"
              markerEnd={`url(#mini-arrow-${a.key})`}
            />
          ))}
        </svg>
      )}
    </div>
  );
}

export const MiniBoardPreview = React.memo(MiniBoardPreviewInner);
