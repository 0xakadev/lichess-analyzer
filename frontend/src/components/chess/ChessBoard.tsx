"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Config } from "chessground/config";
import type { DrawShape } from "chessground/draw";
import type { Key } from "chessground/types";
import { MoveBadge, SpecialChessBadge } from "@/components/chess/MoveBadge";
import { useSettings } from "@/lib/context";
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

export interface GameEndBanner {
  title: string;
  subtitle?: string;
  tone: "win" | "loss" | "draw" | "mate";
}

type BoardFxState = {
  id: number;
  kind: "checkmate" | "gameEnd" | "check" | "capture" | "brilliant";
  square?: string | null;
  winnerSquare?: string | null;
  banner?: GameEndBanner | null;
};

const MATE_SPARKS: ReadonlyArray<{ tx: string; ty: string; rot: string; color: string; size: number; delay: number }> = [
  { tx: "-62px", ty: "-58px", rot: "140deg", color: "#fbbf24", size: 8, delay: 0 },
  { tx: "58px", ty: "-64px", rot: "-160deg", color: "#34d399", size: 7, delay: 25 },
  { tx: "-74px", ty: "12px", rot: "200deg", color: "#f87171", size: 7, delay: 40 },
  { tx: "76px", ty: "8px", rot: "-190deg", color: "#fbbf24", size: 8, delay: 15 },
  { tx: "-44px", ty: "62px", rot: "120deg", color: "#38bdf8", size: 6, delay: 50 },
  { tx: "48px", ty: "58px", rot: "-130deg", color: "#f472b6", size: 6, delay: 30 },
  { tx: "0px", ty: "-78px", rot: "180deg", color: "#fde047", size: 8, delay: 10 },
  { tx: "-22px", ty: "-70px", rot: "-150deg", color: "#10b981", size: 6, delay: 55 },
  { tx: "28px", ty: "-72px", rot: "170deg", color: "#fb7185", size: 6, delay: 35 },
  { tx: "-66px", ty: "-28px", rot: "-110deg", color: "#2dd4bf", size: 6, delay: 45 },
  { tx: "66px", ty: "-26px", rot: "135deg", color: "#fde047", size: 7, delay: 20 },
  { tx: "4px", ty: "72px", rot: "-180deg", color: "#34d399", size: 6, delay: 60 },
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
  gameEndBanner = null,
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
  gameEndBanner?: GameEndBanner | null;
  coordinates?: boolean;
  themeOverride?: BoardTheme;
  flush?: boolean;
  className?: string;
}) {
  const { settings } = useSettings();
  const activeTheme = themeOverride ?? settings.boardTheme;
  const activeCoords = coordinates ?? settings.showCoordinates;
  const animationsEnabled = settings.animationSpeed !== "off";
  const animDuration =
    settings.animationSpeed === "off" ? 0 : settings.animationSpeed === "fast" ? 80 : 160;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  const fenRef = useRef(fen);
  const promotionPickerRef = useRef(promotionPicker);
  const prevFenRef = useRef<string | null>(null);
  const prevPieceCountRef = useRef<number | null>(null);
  const fxSeqRef = useRef(0);
  const fxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pendingPromotion, setPendingPromotion] = useState<{
    from: Key;
    to: Key;
    color: "w" | "b";
  } | null>(null);
  const [activeFx, setActiveFx] = useState<BoardFxState | null>(null);

  useEffect(() => {
    onMoveRef.current = onMove;
    fenRef.current = fen;
    promotionPickerRef.current = promotionPicker;
  }, [onMove, fen, promotionPicker]);

  useEffect(() => {
    setPendingPromotion(null);
  }, [fen]);

  const allowDrag = interactive && !viewOnly;

  // Parse FEN at most once per position change and reuse for turn, check, checkmate, castling arrows & legal dests
  const parsedPosition = useMemo(() => {
    const parts = fen.split(" ");
    const turnColor: "white" | "black" = parts[1] === "b" ? "black" : "white";
    let chess: Chess | null = null;
    let checkKey: "white" | "black" | false = false;
    let checkedKingSquare: string | null = null;
    let isCheckmate = false;
    let isStalemate = false;
    let winnerColor: "white" | "black" | null = null;
    let winnerKingSquare: string | null = null;
    let pieceCount = 0;
    let dests: Map<Key, Key[]> | undefined;

    try {
      chess = new Chess(fen);
      for (const row of chess.board()) {
        for (const sq of row) {
          if (sq) pieceCount++;
        }
      }
      if (chess.isCheck()) {
        const side = chess.turn();
        checkKey = side === "w" ? "white" : "black";
        checkedKingSquare = chess.findPiece({ type: "k", color: side })[0] ?? null;
      }
      isCheckmate = chess.isCheckmate();
      isStalemate = chess.isStalemate();
      if (isCheckmate) {
        winnerColor = turnColor === "white" ? "black" : "white";
        winnerKingSquare =
          chess.findPiece({ type: "k", color: winnerColor === "white" ? "w" : "b" })[0] ?? null;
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

    return {
      chess,
      turnColor,
      checkKey,
      checkedKingSquare,
      isCheckmate,
      isStalemate,
      winnerColor,
      winnerKingSquare,
      pieceCount,
      dests,
    };
  }, [fen, allowDrag]);

  const effectiveSpecialBadges = useMemo(() => {
    if (specialBadges && specialBadges.length > 0) return specialBadges;
    if (!parsedPosition.isCheckmate) return [];
    const auto: Array<{ square: string; type: SpecialBadgeType }> = [];
    if (parsedPosition.winnerKingSquare) {
      auto.push({ square: parsedPosition.winnerKingSquare, type: "winner" });
    }
    if (parsedPosition.checkedKingSquare) {
      auto.push({
        square: parsedPosition.checkedKingSquare,
        type: parsedPosition.turnColor === "white" ? "checkmate_light" : "checkmate_dark",
      });
    }
    return auto;
  }, [
    specialBadges,
    parsedPosition.isCheckmate,
    parsedPosition.winnerKingSquare,
    parsedPosition.checkedKingSquare,
    parsedPosition.turnColor,
  ]);

  useEffect(() => {
    const prevFen = prevFenRef.current;
    const prevPieces = prevPieceCountRef.current;
    prevFenRef.current = fen;
    prevPieceCountRef.current = parsedPosition.pieceCount;

    if (fxTimerRef.current) {
      clearTimeout(fxTimerRef.current);
      fxTimerRef.current = null;
    }

    // Never fire unsolicited shake/particles on initial mount
    if (prevFen === null || prevFen === fen) {
      return;
    }

    if (!animationsEnabled) {
      setActiveFx(null);
      return;
    }

    const trigger = (fx: Omit<BoardFxState, "id">, durationMs: number) => {
      const id = ++fxSeqRef.current;
      setActiveFx({ ...fx, id });
      fxTimerRef.current = setTimeout(() => {
        setActiveFx((cur) => (cur?.id === id ? null : cur));
      }, durationMs);
    };

    if (parsedPosition.isCheckmate) {
      const autoBanner: GameEndBanner = gameEndBanner ?? {
        title: "Checkmate!",
        subtitle: parsedPosition.winnerColor === "white" ? "White wins" : "Black wins",
        tone: "mate",
      };
      trigger(
        {
          kind: "checkmate",
          square: parsedPosition.checkedKingSquare,
          winnerSquare: parsedPosition.winnerKingSquare,
          banner: autoBanner,
        },
        1900
      );
      return;
    }

    if (gameEndBanner) {
      trigger({ kind: "gameEnd", banner: gameEndBanner }, 2000);
      return;
    }

    if (badge && (badge.classification === "brilliant" || badge.classification === "great")) {
      trigger({ kind: "brilliant", square: badge.square }, 700);
      return;
    }

    if (parsedPosition.checkKey && parsedPosition.checkedKingSquare) {
      trigger({ kind: "check", square: parsedPosition.checkedKingSquare }, 460);
      return;
    }

    if (prevPieces !== null && parsedPosition.pieceCount < prevPieces && lastMove?.[1]) {
      trigger({ kind: "capture", square: lastMove[1] }, 400);
      return;
    }

    setActiveFx(null);
  }, [
    fen,
    animationsEnabled,
    parsedPosition.pieceCount,
    parsedPosition.isCheckmate,
    parsedPosition.checkKey,
    parsedPosition.checkedKingSquare,
    parsedPosition.winnerKingSquare,
    parsedPosition.winnerColor,
    gameEndBanner,
    badge,
    lastMove,
  ]);

  useEffect(() => {
    return () => {
      if (fxTimerRef.current) clearTimeout(fxTimerRef.current);
    };
  }, []);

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
    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        cgRef.current?.redrawAll();
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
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
  const matedKingPos =
    parsedPosition.isCheckmate && parsedPosition.checkedKingSquare
      ? squareToPercent(parsedPosition.checkedKingSquare, orientation)
      : null;
  const fxTargetPos = activeFx?.square ? squareToPercent(activeFx.square, orientation) : null;
  const fxWinnerPos = activeFx?.winnerSquare ? squareToPercent(activeFx.winnerSquare, orientation) : null;

  const borderOuterClass = flush
    ? "rounded-none border-0 ring-0 shadow-none"
    : settings.boardBorder === "framed"
      ? "rounded-[5px] p-[3px] bg-card border border-border shadow-sm"
      : settings.boardBorder === "minimal"
        ? "rounded-[3px] overflow-hidden border border-border shadow-none"
        : "rounded-[4px] overflow-hidden border border-black/15 dark:border-white/15 shadow-sm";

  const boardInner = (
    <div
      className={`relative aspect-square w-full select-none overflow-hidden ${
        flush
          ? "rounded-none"
          : settings.boardBorder === "framed"
            ? "rounded-[3px]"
            : "rounded-[inherit]"
      } board-${activeTheme} pieces-${settings.pieceStyle} ${
        activeFx?.kind === "checkmate" && animationsEnabled ? "chess-fx-board-shake" : ""
      }`}
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Persistent crimson glow on mated king square */}
      {matedKingPos && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute z-20 rounded-[2px] bg-red-600/25 ${
            animationsEnabled ? "chess-fx-mate-glow" : ""
          }`}
          style={{
            width: "12.5%",
            height: "12.5%",
            left: `${matedKingPos.left}%`,
            top: `${matedKingPos.top}%`,
          }}
        />
      )}

      {/* Transient board visual effects (checkmate shockwave/sparks, check flash, capture ring, brilliant sparkle) */}
      {activeFx?.kind === "checkmate" && fxTargetPos && (
        <div
          key={`mate-wave-${activeFx.id}`}
          aria-hidden="true"
          className="pointer-events-none absolute z-25 rounded-full border-[3px] border-red-500/90 chess-fx-mate-shockwave"
          style={{
            width: "12.5%",
            height: "12.5%",
            left: `${fxTargetPos.left}%`,
            top: `${fxTargetPos.top}%`,
          }}
        />
      )}

      {activeFx?.kind === "checkmate" && (
        <div
          key={`mate-sparks-${activeFx.id}`}
          aria-hidden="true"
          className="pointer-events-none absolute z-35"
          style={{
            left: fxWinnerPos ? `${fxWinnerPos.left + 6.25}%` : "50%",
            top: fxWinnerPos ? `${fxWinnerPos.top + 6.25}%` : "50%",
          }}
        >
          {MATE_SPARKS.map((s, idx) => (
            <span
              key={idx}
              className="chess-fx-spark absolute rounded-[2px]"
              style={
                {
                  width: s.size,
                  height: s.size,
                  backgroundColor: s.color,
                  animationDelay: `${s.delay}ms`,
                  "--tx": s.tx,
                  "--ty": s.ty,
                  "--rot": s.rot,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {activeFx?.kind === "check" && fxTargetPos && (
        <div
          key={`check-${activeFx.id}`}
          aria-hidden="true"
          className="pointer-events-none absolute z-25 rounded-[2px] ring-[3px] ring-inset ring-red-500/90 bg-red-500/20 chess-fx-check-flash"
          style={{
            width: "12.5%",
            height: "12.5%",
            left: `${fxTargetPos.left}%`,
            top: `${fxTargetPos.top}%`,
          }}
        />
      )}

      {activeFx?.kind === "capture" && fxTargetPos && (
        <div
          key={`capture-${activeFx.id}`}
          aria-hidden="true"
          className="pointer-events-none absolute z-25 rounded-full border-2 border-amber-300/80 chess-fx-capture-ring"
          style={{
            width: "12.5%",
            height: "12.5%",
            left: `${fxTargetPos.left}%`,
            top: `${fxTargetPos.top}%`,
          }}
        />
      )}

      {activeFx?.kind === "brilliant" && fxTargetPos && (
        <div
          key={`brilliant-${activeFx.id}`}
          aria-hidden="true"
          className="pointer-events-none absolute z-25 rounded-full border-[3px] border-teal-300/90 shadow-[0_0_16px_rgba(45,212,191,0.75)] chess-fx-brilliant-ring"
          style={{
            width: "12.5%",
            height: "12.5%",
            left: `${fxTargetPos.left}%`,
            top: `${fxTargetPos.top}%`,
          }}
        />
      )}

      {activeFx?.banner && (activeFx.kind === "checkmate" || activeFx.kind === "gameEnd") && (
        <div
          key={`banner-${activeFx.id}`}
          aria-hidden="true"
          className={`pointer-events-none absolute top-[6%] left-1/2 z-35 flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-bold shadow-sm backdrop-blur-md whitespace-nowrap chess-fx-banner ${
            activeFx.banner.tone === "mate"
              ? "border-red-500/60 bg-neutral-950/88 text-white"
              : activeFx.banner.tone === "win"
                ? "border-emerald-500/60 bg-neutral-950/88 text-emerald-100"
                : activeFx.banner.tone === "loss"
                  ? "border-rose-500/50 bg-neutral-950/88 text-rose-100"
                  : "border-white/25 bg-neutral-950/85 text-neutral-100"
          }`}
        >
          <span className="tracking-tight">{activeFx.banner.title}</span>
          {activeFx.banner.subtitle && (
            <span className="font-medium text-[11px] opacity-80">· {activeFx.banner.subtitle}</span>
          )}
        </div>
      )}

      {badgePos && badge && (
        <div
          key={`badge-${badge.square}-${badge.classification}-${fen}`}
          className={`pointer-events-none absolute z-30 flex items-center justify-center ${
            animationsEnabled ? "chess-fx-badge-pop" : ""
          }`}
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
      {effectiveSpecialBadges.map((sb, idx) => {
        const pos = squareToPercent(sb.square, orientation);
        if (!pos) return null;
        const overlapsMoveBadge = badge?.square === sb.square;
        const leftPct = overlapsMoveBadge
          ? Math.max(0.4, pos.left - 0.8)
          : Math.min(94.2, Math.max(0.4, pos.left + 8.8));
        const topPct = Math.min(94.2, Math.max(0.4, pos.top - 1.2));
        return (
          <div
            key={`${sb.type}-${sb.square}-${idx}-${fen}`}
            className={`pointer-events-none absolute z-30 flex items-center justify-center ${
              animationsEnabled ? "chess-fx-badge-pop" : ""
            }`}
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
            className="absolute flex flex-col bg-card/95 border border-border rounded-md shadow-sm overflow-hidden"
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
