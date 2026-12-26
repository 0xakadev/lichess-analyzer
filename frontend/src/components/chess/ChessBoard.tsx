"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Config } from "chessground/config";
import type { DrawShape } from "chessground/draw";
import type { Key } from "chessground/types";
import { MoveBadge, SpecialChessBadge } from "@/components/chess/MoveBadge";
import { useApp } from "@/lib/context";
import type { BoardTheme, MoveClassification, SpecialBadgeType } from "@/lib/types";

export interface BoardArrow {
  orig: string;
  dest: string;
  brush?: "green" | "blue" | "red" | "yellow" | "paleGreen" | "paleBlue";
}

function squareToPercent(sq: string, orientation: "white" | "black"): { left: number; top: number } | null {
  if (!sq || sq.length < 2) return null;
  const file = sq.charCodeAt(0) - 97;
  const rank = parseInt(sq[1], 10) - 1;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  const col = orientation === "white" ? file : 7 - file;
  const row = orientation === "white" ? 7 - rank : rank;
  return { left: col * 12.5, top: row * 12.5 };
}

function normalizeCastlingUci(chess: Chess | null, orig: string, dest: string): { orig: Key; dest: Key } {
  if (chess) {
    try {
      const p = chess.get(orig as Square);
      if (p && p.type === "k") {
        if (orig === "e1" && dest === "h1") return { orig: "e1", dest: "g1" };
        if (orig === "e1" && dest === "a1") return { orig: "e1", dest: "c1" };
        if (orig === "e8" && dest === "h8") return { orig: "e8", dest: "g8" };
        if (orig === "e8" && dest === "a8") return { orig: "e8", dest: "c8" };
      }
    } catch {
      // ignore
    }
  }
  return { orig: orig as Key, dest: dest as Key };
}

const PROMO_PIECES: Array<{ key: "q" | "r" | "b" | "n"; code: string; label: string }> = [
  { key: "q", code: "Q", label: "Queen" },
  { key: "r", code: "R", label: "Rook" },
  { key: "b", code: "B", label: "Bishop" },
  { key: "n", code: "N", label: "Knight" },
];

function ChessBoardInner({
  fen,
  orientation = "white",
  lastMove,
  arrows = [],
  interactive = false,
  viewOnly = false,
  promotionPicker = false,
  onMove,
  badge,
  specialBadges = [],
  coordinates,
  themeOverride,
  flush = false,
  className = "",
}: {
  fen: string;
  orientation?: "white" | "black";
  lastMove?: [string, string] | null;
  arrows?: BoardArrow[];
  interactive?: boolean;
  viewOnly?: boolean;
  promotionPicker?: boolean;
  onMove?: (from: string, to: string, san: string, uci: string, fenAfter: string) => void;
  badge?: { square: string; classification: MoveClassification } | null;
  specialBadges?: Array<{ square: string; type: SpecialBadgeType }>;
  coordinates?: boolean;
  themeOverride?: BoardTheme;
  flush?: boolean;
  className?: string;
}) {
  const { settings } = useApp();
  const activeTheme = themeOverride ?? settings.boardTheme;
  const activeCoords = coordinates ?? settings.showCoordinates;
  const animDuration =
    settings.animationSpeed === "off" ? 0 : settings.animationSpeed === "fast" ? 80 : 160;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  const fenRef = useRef(fen);
  const promotionPickerRef = useRef(promotionPicker);

  const [pendingPromotion, setPendingPromotion] = useState<{
    from: Key;
    to: Key;
    color: "w" | "b";
  } | null>(null);

  useEffect(() => {
    onMoveRef.current = onMove;
    fenRef.current = fen;
    promotionPickerRef.current = promotionPicker;
  }, [onMove, fen, promotionPicker]);

  useEffect(() => {
    setPendingPromotion(null);
  }, [fen]);

  const allowDrag = interactive && !viewOnly;

  // Parse FEN at most once per position change and reuse for turn, check, castling arrows & legal dests
  const parsedPosition = useMemo(() => {
    const parts = fen.split(" ");
    const turnColor: "white" | "black" = parts[1] === "b" ? "black" : "white";
    let chess: Chess | null = null;
    let checkKey: "white" | "black" | false = false;
    let dests: Map<Key, Key[]> | undefined;

    try {
      chess = new Chess(fen);
      if (chess.isCheck()) {
        checkKey = chess.turn() === "w" ? "white" : "black";
      }
      if (allowDrag) {
        dests = new Map<Key, Key[]>();
        for (const mv of chess.moves({ verbose: true })) {
          const from = mv.from as Key;
          const to = mv.to as Key;
          let arr = dests.get(from);
          if (!arr) {
            arr = [];
            dests.set(from, arr);
          }
          if (!arr.includes(to)) arr.push(to);
        }
      }
    } catch {
      // ignore invalid fen
    }

    return { chess, turnColor, checkKey, dests };
  }, [fen, allowDrag]);

  const shapes: DrawShape[] = useMemo(() => {
    return arrows
      .filter((a) => a.orig && a.dest && a.orig.length >= 2 && a.dest.length >= 2)
      .map((a) => {
        const norm = normalizeCastlingUci(parsedPosition.chess, a.orig, a.dest);
        return {
          orig: norm.orig,
          dest: norm.dest,
          brush: a.brush ?? "green",
        };
      });
  }, [arrows, parsedPosition.chess]);

  const buildConfig = useMemo((): Config => {
    return {
      fen,
      orientation,
      coordinates: activeCoords,
      viewOnly,
      turnColor: parsedPosition.turnColor,
      check: parsedPosition.checkKey,
      lastMove: lastMove ? ([lastMove[0] as Key, lastMove[1] as Key]) : undefined,
      animation: { enabled: animDuration > 0, duration: animDuration },
      drawable: {
        enabled: !viewOnly,
        visible: true,
        autoShapes: shapes,
      },
      movable: allowDrag
        ? {
            free: false,
            color: parsedPosition.turnColor,
            dests: parsedPosition.dests,
            showDests: true,
            events: {
              after: (orig: Key, dest: Key) => {
                try {
                  const chess = new Chess(fenRef.current);
                  const piece = chess.get(orig as Square);
                  const isPromo =
                    promotionPickerRef.current &&
                    piece &&
                    piece.type === "p" &&
                    ((piece.color === "w" && dest[1] === "8") || (piece.color === "b" && dest[1] === "1"));

                  if (isPromo) {
                    const testPromo = chess.move({ from: orig, to: dest, promotion: "q" });
                    if (testPromo) {
                      setPendingPromotion({ from: orig, to: dest, color: piece.color });
                      return;
                    }
                  }

                  const mv = chess.move({ from: orig, to: dest, promotion: "q" });
                  if (mv && onMoveRef.current) {
                    onMoveRef.current(orig, dest, mv.san, `${mv.from}${mv.to}${mv.promotion ?? ""}`, chess.fen());
                  }
                } catch {
                  cgRef.current?.set({ fen: fenRef.current });
                }
              },
            },
          }
        : { free: false, color: undefined },
    };
  }, [fen, orientation, activeCoords, animDuration, viewOnly, allowDrag, parsedPosition, lastMove, shapes]);

  useEffect(() => {
    if (!containerRef.current) return;
    if (!cgRef.current) {
      cgRef.current = Chessground(containerRef.current, buildConfig);
    } else {
      cgRef.current.set(buildConfig);
    }
  }, [buildConfig]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      cgRef.current?.redrawAll();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      cgRef.current?.destroy();
      cgRef.current = null;
    };
  }, []);

  const handleSelectPromotion = (promo: "q" | "r" | "b" | "n") => {
    if (!pendingPromotion) return;
    try {
      const chess = new Chess(fenRef.current);
      const mv = chess.move({
        from: pendingPromotion.from,
        to: pendingPromotion.to,
        promotion: promo,
      });
      setPendingPromotion(null);
      if (mv && onMoveRef.current) {
        onMoveRef.current(
          pendingPromotion.from,
          pendingPromotion.to,
          mv.san,
          `${mv.from}${mv.to}${mv.promotion ?? ""}`,
          chess.fen()
        );
      }
    } catch {
      setPendingPromotion(null);
      cgRef.current?.set({ fen: fenRef.current });
    }
  };

  const handleCancelPromotion = () => {
    setPendingPromotion(null);
    cgRef.current?.set({ fen: fenRef.current });
  };

  const badgePos = badge ? squareToPercent(badge.square, orientation) : null;
  const promoPos = pendingPromotion ? squareToPercent(pendingPromotion.to, orientation) : null;
  const promoOpensDown = promoPos ? promoPos.top < 50 : true;

  const borderOuterClass = flush
    ? "rounded-none border-0 ring-0 shadow-none"
    : settings.boardBorder === "framed"
      ? "rounded-[5px] p-[3px] bg-card border border-border shadow-sm"
      : settings.boardBorder === "minimal"
        ? "rounded-[3px] overflow-hidden border border-border shadow-none"
        : "rounded-[4px] overflow-hidden border border-black/15 dark:border-white/15 shadow-sm dark:shadow-[0_10px_28px_rgba(0,0,0,0.55)]";

  const boardInner = (
    <div
      className={`relative aspect-square w-full select-none overflow-hidden ${
        flush
          ? "rounded-none"
          : settings.boardBorder === "framed"
            ? "rounded-[3px]"
            : "rounded-[inherit]"
      } board-${activeTheme} pieces-${settings.pieceStyle}`}
    >
      <div ref={containerRef} className="w-full h-full" />
      {badgePos && badge && (
        <div
          className="pointer-events-none absolute z-30 flex items-center justify-center"
          style={{
            width: "5.2%",
            height: "5.2%",
            minWidth: 18,
            minHeight: 18,
            maxWidth: 30,
            maxHeight: 30,
            left: `${Math.min(94.2, Math.max(0.4, badgePos.left + 8.8))}%`,
            top: `${Math.min(94.2, Math.max(0.4, badgePos.top - 1.2))}%`,
          }}
        >
          <MoveBadge classification={badge.classification} variant="board" showLabel={false} />
        </div>
      )}
      {specialBadges.map((sb, idx) => {
        const pos = squareToPercent(sb.square, orientation);
        if (!pos) return null;
        const overlapsMoveBadge = badge?.square === sb.square;
        const leftPct = overlapsMoveBadge
          ? Math.max(0.4, pos.left - 0.8)
          : Math.min(94.2, Math.max(0.4, pos.left + 8.8));
        const topPct = Math.min(94.2, Math.max(0.4, pos.top - 1.2));
        return (
          <div
            key={`${sb.type}-${sb.square}-${idx}`}
            className="pointer-events-none absolute z-30 flex items-center justify-center"
            style={{
              width: "5.4%",
              height: "5.4%",
              minWidth: 19,
              minHeight: 19,
              maxWidth: 32,
              maxHeight: 32,
              left: `${leftPct}%`,
              top: `${topPct}%`,
            }}
          >
            <SpecialChessBadge type={sb.type} variant="board" showLabel={false} />
          </div>
        );
      })}
      {pendingPromotion && promoPos && (
        <div
          className="absolute inset-0 z-40 bg-black/45"
          onClick={handleCancelPromotion}
          role="dialog"
          aria-label="Choose promotion piece"
        >
          <div
            className="absolute flex flex-col bg-card/95 border border-border rounded-md shadow-xl overflow-hidden"
            style={{
              left: `${promoPos.left}%`,
              width: "12.5%",
              ...(promoOpensDown ? { top: `${promoPos.top}%` } : { bottom: `${100 - promoPos.top - 12.5}%` }),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {(promoOpensDown ? PROMO_PIECES : [...PROMO_PIECES].reverse()).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => handleSelectPromotion(p.key)}
                title={`Promote to ${p.label}`}
                aria-label={`Promote to ${p.label}`}
                className="aspect-square w-full p-1 flex items-center justify-center hover:bg-accent transition-colors cursor-pointer"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/pieces/staunty/${pendingPromotion.color}${p.code}.svg`}
                  alt={p.label}
                  className="w-full h-full object-contain"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return <div className={`aspect-square w-full ${borderOuterClass} ${className}`}>{boardInner}</div>;
}

export const ChessBoard = React.memo(ChessBoardInner);
