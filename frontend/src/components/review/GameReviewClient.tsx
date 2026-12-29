"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Chess } from "chess.js";
import {
  ArrowLeft,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  FlipVertical2,
  Microscope,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Volume2,
  VolumeX,
} from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { playChessSound, playMoveAudio } from "@/lib/chessAudio";
import { useSettings } from "@/lib/context";
import { BADGE_CONFIG, formatClock, formatEvalScore, speedLabel, statusLabel } from "@/lib/format";
import type { BadgeCounts, GameDetailResponse, MoveClassification, SpecialBadgeType } from "@/lib/types";
import { ChessBoard, type BoardArrow, type GameEndBanner } from "@/components/chess/ChessBoard";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { EvalBar } from "@/components/chess/EvalBar";
import { MoveBadge, SpecialChessBadge, patternToSpecialBadge } from "@/components/chess/MoveBadge";
import { CoachPanel } from "@/components/review/CoachPanel";
import { StockfishClient, type LiveEvalResult } from "@/components/review/StockfishRunner";

const EvalGraph = dynamic(
  () => import("@/components/charts/EvalGraph").then((m) => m.EvalGraph),
  { ssr: false, loading: () => <div className="h-[110px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/ui/expandable-panel";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const BADGE_ORDER: MoveClassification[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "forced",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
  "interesting",
];

export function GameReviewClient({
  gameId,
  initialPly,
  initialData = null,
}: {
  gameId: string;
  initialPly: number | null;
  initialData?: GameDetailResponse | null;
}) {
  const { settings, updateSettings, setSettingsOpen } = useSettings();
  const [data, setData] = useState<GameDetailResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const soundOptsRef = useRef({ enabled: settings.soundEnabled, volume: settings.soundVolume });
  soundOptsRef.current = { enabled: settings.soundEnabled, volume: settings.soundVolume };

  const computedInitialPly =
    initialData &&
    initialPly !== null &&
    !Number.isNaN(initialPly) &&
    initialPly >= -1 &&
    initialPly < initialData.analyzed.moves.length
      ? initialPly
      : -1;

  const [ply, setPly] = useState<number>(computedInitialPly);
  const [orientation, setOrientation] = useState<"white" | "black">(initialData?.meta.user_color ?? "white");
  const [rightTab, setRightTab] = useState<"moves" | "report">("moves");
  const [autoPlay, setAutoPlay] = useState(false);

  // Variation exploration & Retry Mistake
  const [customFen, setCustomFen] = useState<string | null>(null);
  const [customLastMove, setCustomLastMove] = useState<[string, string] | null>(null);
  const [retryState, setRetryState] = useState<"idle" | "waiting" | "correct" | "wrong">("idle");
  const [showingBestLine, setShowingBestLine] = useState(false);

  // Stockfish WASM
  const sfRef = useRef<StockfishClient | null>(null);
  const stockfishCancelledRef = useRef(false);
  const [stockfishProgress, setStockfishProgress] = useState<{ current: number; total: number } | null>(null);
  const [liveEvalEnabled, setLiveEvalEnabled] = useState(false);
  const [liveEval, setLiveEval] = useState<LiveEvalResult | null>(null);
  const hydratedGameIdRef = useRef<string | null>(initialData ? gameId : null);
  const activeMoveBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (rightTab === "moves" && ply >= 0) {
      activeMoveBtnRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [ply, rightTab]);

  useEffect(() => {
    if (hydratedGameIdRef.current === gameId && initialData) {
      return;
    }
    let active = true;
    setLoading(true);
    apiGet<GameDetailResponse>(`/api/games/${encodeURIComponent(gameId)}`)
      .then((res) => {
        if (!active) return;
        setData(res);
        setOrientation(res.meta.user_color);
        if (initialPly !== null && !Number.isNaN(initialPly) && initialPly >= -1 && initialPly < res.analyzed.moves.length) {
          setPly(initialPly);
        } else if (res.analyzed.moves.length > 0) {
          setPly(-1);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gameId, initialPly, initialData]);

  useEffect(() => {
    return () => {
      sfRef.current?.destroy();
    };
  }, []);

  const moves = data?.analyzed.moves ?? [];
  const movesRef = useRef(moves);
  movesRef.current = moves;
  const plyRef = useRef(ply);
  plyRef.current = ply;
  const metaRef = useRef(data?.meta ?? null);
  metaRef.current = data?.meta ?? null;
  const gameEndAudioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeMove = ply >= 0 && ply < moves.length ? moves[ply] : null;

  const displayedFen = customFen ?? (activeMove ? activeMove.fenAfter : START_FEN);
  const displayedLastMove: [string, string] | null = customFen
    ? customLastMove
    : activeMove
      ? [activeMove.from, activeMove.to]
      : null;

  useEffect(() => {
    return () => {
      if (gameEndAudioTimerRef.current) clearTimeout(gameEndAudioTimerRef.current);
    };
  }, []);

  const goToPly = useCallback(
    (nextPly: number) => {
      const list = movesRef.current;
      const clamped = Math.max(-1, Math.min(list.length - 1, nextPly));
      const changed = clamped !== plyRef.current;
      plyRef.current = clamped;
      setPly(clamped);
      setCustomFen(null);
      setCustomLastMove(null);
      setRetryState("idle");
      setShowingBestLine(false);

      if (!changed) return;
      if (gameEndAudioTimerRef.current) {
        clearTimeout(gameEndAudioTimerRef.current);
        gameEndAudioTimerRef.current = null;
      }

      const opts = soundOptsRef.current;
      if (clamped === -1) {
        playChessSound("move", opts);
        return;
      }

      const mv = list[clamped];
      if (!mv) return;
      const isLast = clamped === list.length - 1;
      const metaInfo = metaRef.current;
      const isMateEnd = isLast && (metaInfo?.status === "mate" || mv.san.endsWith("#"));
      if (isMateEnd) {
        playChessSound("checkmate", opts);
        return;
      }

      playMoveAudio(
        {
          san: mv.san,
          isCapture: mv.isCapture,
          isCheck: mv.isCheck,
          classification: mv.classification,
        },
        opts
      );

      if (isLast && metaInfo?.result) {
        const endTone =
          metaInfo.result === "win"
            ? "gameWin"
            : metaInfo.result === "loss"
              ? "gameLoss"
              : "gameDraw";
        gameEndAudioTimerRef.current = setTimeout(() => {
          playChessSound(endTone, soundOptsRef.current);
        }, 180);
      }
    },
    [moves.length]
  );

  // Auto-play timer
  useEffect(() => {
    if (!autoPlay) return;
    if (ply >= moves.length - 1) {
      setAutoPlay(false);
      return;
    }
    const timer = setTimeout(() => goToPly(ply + 1), 950);
    return () => clearTimeout(timer);
  }, [autoPlay, ply, moves.length, goToPly]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goToPly(ply - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goToPly(ply + 1);
      } else if (e.key === "ArrowUp" || e.key === "Home") {
        e.preventDefault();
        goToPly(-1);
      } else if (e.key === "ArrowDown" || e.key === "End") {
        e.preventDefault();
        goToPly(moves.length - 1);
      } else if (e.key === "f" || e.key === "F") {
        setOrientation((o) => (o === "white" ? "black" : "white"));
      } else if (e.key === " ") {
        e.preventDefault();
        setAutoPlay((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ply, moves.length, goToPly]);

  // Live Stockfish position eval
  useEffect(() => {
    if (!liveEvalEnabled || !data) {
      setLiveEval(null);
      return;
    }
    if (!sfRef.current) sfRef.current = new StockfishClient();
    let cancelled = false;
    sfRef.current.cancel();
    void sfRef.current.evaluateFen(displayedFen, 12).then((res) => {
      if (!cancelled) setLiveEval(res);
    });
    return () => {
      cancelled = true;
    };
  }, [liveEvalEnabled, displayedFen, data]);

  // Arrows
  const arrows: BoardArrow[] = useMemo(() => {
    const list: BoardArrow[] = [];
    if (retryState === "waiting") {
      return [];
    }
    if (showingBestLine && activeMove?.bestUci) {
      list.push({ orig: activeMove.bestUci.slice(0, 2), dest: activeMove.bestUci.slice(2, 4), brush: "green" });
    } else if (
      !customFen &&
      activeMove?.bestUci &&
      activeMove.bestUci !== activeMove.uci &&
      (activeMove.classification === "blunder" ||
        activeMove.classification === "mistake" ||
        activeMove.classification === "miss")
    ) {
      list.push({ orig: activeMove.bestUci.slice(0, 2), dest: activeMove.bestUci.slice(2, 4), brush: "paleGreen" });
    }
    if (liveEvalEnabled && liveEval?.bestUci) {
      list.push({ orig: liveEval.bestUci.slice(0, 2), dest: liveEval.bestUci.slice(2, 4), brush: "blue" });
    }
    return list;
  }, [activeMove, showingBestLine, retryState, customFen, liveEvalEnabled, liveEval]);

  const boardBadge = useMemo(() => {
    if (customFen || retryState === "waiting" || !activeMove?.classification) return null;
    return { square: activeMove.to, classification: activeMove.classification };
  }, [customFen, retryState, activeMove]);

  const boardSpecialBadges = useMemo((): Array<{ square: string; type: SpecialBadgeType }> => {
    if (!data || customFen || retryState === "waiting" || ply !== moves.length - 1 || moves.length === 0) {
      return [];
    }
    const list: Array<{ square: string; type: SpecialBadgeType }> = [];
    try {
      const c = new Chess(displayedFen);
      const isMate = data.meta.status === "mate" || c.isCheckmate();
      const isTimeout = data.meta.status === "outoftime" || data.meta.status === "timeout";
      const isResign = data.meta.status === "resign";
      if (data.meta.result === "draw") {
        const whiteKing = c.findPiece({ type: "k", color: "w" })[0];
        const blackKing = c.findPiece({ type: "k", color: "b" })[0];
        if (whiteKing) list.push({ square: whiteKing, type: "draw_light" });
        if (blackKing) list.push({ square: blackKing, type: "draw_dark" });
      } else {
        const winnerColor: "white" | "black" =
          data.meta.result === "win"
            ? data.meta.user_color
            : data.meta.user_color === "white"
              ? "black"
              : "white";
        const loserColor: "white" | "black" = winnerColor === "white" ? "black" : "white";
        const winnerKings = c.findPiece({ type: "k", color: winnerColor === "white" ? "w" : "b" });
        const loserKings = c.findPiece({ type: "k", color: loserColor === "white" ? "w" : "b" });
        if (winnerKings[0]) {
          list.push({ square: winnerKings[0], type: "winner" });
        }
        if (loserKings[0]) {
          if (isMate) {
            list.push({
              square: loserKings[0],
              type: loserColor === "white" ? "checkmate_light" : "checkmate_dark",
            });
          } else if (isTimeout) {
            list.push({
              square: loserKings[0],
              type: loserColor === "white" ? "timeout_light" : "timeout_dark",
            });
          } else if (isResign) {
            list.push({
              square: loserKings[0],
              type: loserColor === "white" ? "resign_light" : "resign_dark",
            });
          }
        }
      }
    } catch {
      // ignore invalid fen
    }
    return list;
  }, [data, customFen, retryState, ply, moves.length, displayedFen]);

  const boardGameEndBanner = useMemo((): GameEndBanner | null => {
    if (!data || customFen || retryState === "waiting" || ply !== moves.length - 1 || moves.length === 0) {
      return null;
    }
    const { status, result, user_color } = data.meta;
    if (result === "draw") {
      return {
        title: status === "stalemate" ? "Stalemate" : "Draw",
        subtitle: statusLabel(status),
        tone: "draw",
      };
    }
    const winnerName =
      result === "win"
        ? user_color === "white"
          ? "White"
          : "Black"
        : user_color === "white"
          ? "Black"
          : "White";
    if (status === "mate") {
      return {
        title: "Checkmate!",
        subtitle: `${winnerName} wins`,
        tone: "mate",
      };
    }
    return {
      title: result === "win" ? "Victory" : "Defeat",
      subtitle: `${winnerName} wins · ${statusLabel(status)}`,
      tone: result === "win" ? "win" : "loss",
    };
  }, [data, customFen, retryState, ply, moves.length]);

  const handleBoardMove = (from: string, to: string, san: string, uci: string, fenAfter: string) => {
    const opts = soundOptsRef.current;
    if (retryState === "waiting" && activeMove?.bestUci) {
      if (uci.slice(0, 4) === activeMove.bestUci.slice(0, 4)) {
        playChessSound(san.endsWith("#") ? "checkmate" : "correct", opts);
        setRetryState("correct");
        setCustomFen(fenAfter);
        setCustomLastMove([from, to]);
      } else {
        playChessSound("wrong", opts);
        setRetryState("wrong");
      }
      return;
    }
    playMoveAudio({ san }, opts);
    setCustomFen(fenAfter);
    setCustomLastMove([from, to]);
  };

  const handleStartRetry = () => {
    if (!activeMove) return;
    setRetryState("waiting");
    setShowingBestLine(false);
    setCustomFen(activeMove.fenBefore);
    setCustomLastMove(null);
  };

  const handleCancelRetry = () => {
    setRetryState("idle");
    setCustomFen(null);
    setCustomLastMove(null);
  };

  const handleShowBestLine = () => {
    if (!activeMove || !activeMove.bestUci) return;
    if (showingBestLine) {
      setShowingBestLine(false);
      setCustomFen(null);
      setCustomLastMove(null);
    } else {
      setRetryState("idle");
      setShowingBestLine(true);
      try {
        const c = new Chess(activeMove.fenBefore);
        const norm = activeMove.bestUci;
        const mv = c.move({ from: norm.slice(0, 2), to: norm.slice(2, 4), promotion: norm[4] });
        if (mv) {
          setCustomFen(activeMove.fenBefore);
          setCustomLastMove([mv.from, mv.to]);
        }
      } catch {
        setCustomFen(activeMove.fenBefore);
      }
    }
  };

  const handleCancelStockfish = () => {
    stockfishCancelledRef.current = true;
    sfRef.current?.cancel();
    setStockfishProgress(null);
  };

  const handleRunStockfish = async () => {
    if (!data || stockfishProgress) return;
    if (!sfRef.current) sfRef.current = new StockfishClient();
    stockfishCancelledRef.current = false;
    const sans = data.analyzed.moves.map((m) => m.san);
    setStockfishProgress({ current: 0, total: sans.length });
    try {
      const reviewDepth = Math.min(16, Math.max(12, settings.defaultDepth - 4));
      const evals = await sfRef.current.analyzeGame(sans, reviewDepth, (cur, total) => {
        if (!stockfishCancelledRef.current) {
          setStockfishProgress({ current: cur, total });
        }
      });
      if (!stockfishCancelledRef.current && evals.length === sans.length && evals.length > 0) {
        const updated = await apiPost<GameDetailResponse>(`/api/games/${encodeURIComponent(gameId)}/analysis`, {
          analysis: evals,
        });
        if (!stockfishCancelledRef.current) {
          setData(updated);
        }
      }
    } catch (err) {
      if (!stockfishCancelledRef.current) {
        alert(`Stockfish analysis failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setStockfishProgress(null);
    }
  };

  const evalForBar = useMemo(() => {
    if (liveEvalEnabled && liveEval) {
      return { cp: liveEval.cpWhite, mate: liveEval.mateWhite };
    }
    if (activeMove) {
      return { cp: activeMove.evalAfterCp, mate: activeMove.mateAfter };
    }
    return { cp: 18, mate: null };
  }, [liveEvalEnabled, liveEval, activeMove]);

  if (loading) {
    return <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] p-8 text-center text-sm text-muted-foreground">Loading game review...</div>;
  }
  if (error || !data) {
    return (
      <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] p-8 text-center">
        <p className="text-sm text-red-600 dark:text-red-400 mb-3">{error ?? "Game not found"}</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/games">Back to Games</Link>
        </Button>
      </div>
    );
  }

  const { meta, analyzed, patterns, trades } = data;
  const whiteName = meta.whitePlayer?.user?.name ?? "White";
  const blackName = meta.blackPlayer?.user?.name ?? "Black";
  const topColor: "white" | "black" = orientation === "white" ? "black" : "white";
  const bottomColor: "white" | "black" = orientation;

  const getPlayerClock = (color: "white" | "black"): number | null => {
    for (let i = Math.min(ply, moves.length - 1); i >= 0; i--) {
      if (moves[i].color === color && moves[i].clockRemainingSec !== null) {
        return moves[i].clockRemainingSec;
      }
    }
    return meta.clock_initial;
  };

  const getPlayerMat = (color: "white" | "black"): number => {
    const m = activeMove;
    if (!m) return 0;
    return color === "white" ? m.materialWhite - m.materialBlack : m.materialBlack - m.materialWhite;
  };

  const PlayerStrip = ({ color }: { color: "white" | "black" }) => {
    const name = color === "white" ? whiteName : blackName;
    const rating = color === "white" ? meta.whitePlayer?.rating : meta.blackPlayer?.rating;
    const diff = color === "white" ? meta.whitePlayer?.ratingDiff : meta.blackPlayer?.ratingDiff;
    const acc = color === "white" ? analyzed.whiteAccuracy : analyzed.blackAccuracy;
    const matDiff = getPlayerMat(color);
    const clk = getPlayerClock(color);
    const isLow = clk !== null && clk < 15;
    const isWinner =
      meta.result !== "draw" &&
      ((meta.result === "win" && meta.user_color === color) ||
        (meta.result === "loss" && meta.user_color !== color));
    const isMated = meta.result !== "draw" && meta.status === "mate" && !isWinner;
    return (
      <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-3.5 h-3.5 rounded-sm border shrink-0 ${
              color === "white"
                ? "bg-white border-neutral-400 dark:bg-[#f4f4f5] dark:border-border"
                : "bg-neutral-900 border-neutral-600 dark:bg-[#141414] dark:border-neutral-400/70"
            }`}
          />
          <span className="font-semibold text-sm truncate">{name}</span>
          {isWinner && <SpecialChessBadge type="winner" size="xs" showLabel={false} />}
          {isMated && (
            <SpecialChessBadge
              type={color === "white" ? "checkmate_light" : "checkmate_dark"}
              size="xs"
              showLabel={false}
            />
          )}
          {rating ? <span className="text-xs text-muted-foreground tabular-nums">({rating})</span> : null}
          {diff !== undefined && diff !== null ? (
            <span
              className={`text-[11px] font-medium tabular-nums ${
                diff >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
              }`}
            >
              {diff > 0 ? "+" : ""}
              {diff}
            </span>
          ) : null}
          {matDiff > 0 ? <span className="text-[11px] text-brand font-mono">+{matDiff}</span> : null}
          {acc !== null ? (
            <Badge variant="outline" className="font-mono tabular-nums">
              {acc}%
            </Badge>
          ) : null}
        </div>
        <div
          className={`px-2 py-0.5 rounded font-mono text-sm font-bold tabular-nums ${
            isLow ? "bg-red-500/20 text-red-700 dark:text-red-300" : "bg-muted text-foreground"
          }`}
        >
          {formatClock(clk)}
        </div>
      </div>
    );
  };

  // Group moves into pairs for Chess.com / Lichess move list
  const moveRows: { num: number; white?: typeof moves[number]; black?: typeof moves[number] }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    moveRows.push({ num: i / 2 + 1, white: moves[i], black: moves[i + 1] });
  }

  const boardCardClass =
    settings.boardBorder === "framed"
      ? "rounded-[14px] p-[4px] gap-[4px] border border-border bg-panel dark:bg-[#282828] shadow-sm flex items-stretch"
      : settings.boardBorder === "minimal"
        ? "rounded-[10px] overflow-hidden border border-border bg-card shadow-none flex items-stretch"
        : "rounded-[12px] overflow-hidden border border-border bg-card shadow-sm flex items-stretch";

  return (
    <div className="max-w-[1260px] mx-auto w-full">
      <PageHeader
        title="Game Review"
        subtitle={`${whiteName} vs ${blackName}${meta.opening_name ? ` · ${meta.opening_name}` : ""}`}
        className="mb-2"
      />
      {/* Main Centered Split Layout — Full-Bleed Board First */}
      <div className="grid grid-cols-1 lg:grid-cols-[auto_minmax(340px,420px)] justify-center gap-3 items-start">
        {/* Left: Board Column (~18% larger, fits viewport cleanly) */}
        <div className="w-full lg:w-[min(660px,calc(100vh-146px))] mx-auto flex flex-col gap-1.5">
          <PlayerStrip color={topColor} />

          <div className={boardCardClass}>
            <EvalBar
              cpWhite={evalForBar.cp}
              mateWhite={evalForBar.mate}
              orientation={orientation}
              flush={settings.boardBorder !== "framed"}
            />
            <div className="flex-1 min-w-0">
              <ChessBoard
                fen={displayedFen}
                orientation={orientation}
                lastMove={displayedLastMove}
                arrows={arrows}
                interactive
                onMove={handleBoardMove}
                badge={boardBadge}
                specialBadges={boardSpecialBadges}
                gameEndBanner={boardGameEndBanner}
                flush={settings.boardBorder !== "framed"}
              />
            </div>
          </div>

          <PlayerStrip color={bottomColor} />

          {/* Compact Controls */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="size-8" onClick={() => goToPly(-1)} title="Start (↑)" aria-label="Start">
                <ChevronFirst className="w-4 h-4" />
              </Button>
              <Button variant="outline" size="icon" className="size-8" onClick={() => goToPly(ply - 1)} title="Prev (←)" aria-label="Previous move">
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                onClick={() => setAutoPlay((p) => !p)}
                title="Auto-play (Space)"
                aria-label={autoPlay ? "Pause" : "Auto-play"}
              >
                {autoPlay ? <Pause className="w-4 h-4 text-brand" /> : <Play className="w-4 h-4" />}
              </Button>
              <Button variant="outline" size="icon" className="size-8" onClick={() => goToPly(ply + 1)} title="Next (→)" aria-label="Next move">
                <ChevronRight className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                onClick={() => goToPly(moves.length - 1)}
                title="End (↓)"
                aria-label="End"
              >
                <ChevronLast className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8 ml-1"
                onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
                title="Flip board (F)"
                aria-label="Flip board"
              >
                <FlipVertical2 className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                onClick={() => updateSettings({ soundEnabled: !settings.soundEnabled })}
                title={settings.soundEnabled ? "Mute sounds" : "Enable sounds"}
                aria-label={settings.soundEnabled ? "Mute sounds" : "Enable sounds"}
              >
                {settings.soundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4 text-muted-foreground" />
                )}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                onClick={() => setSettingsOpen(true)}
                title="Board & piece settings"
                aria-label="Board settings"
              >
                <Settings className="w-4 h-4" />
              </Button>
            </div>

            {customFen && retryState !== "waiting" && (
              <Button
                variant="brand"
                size="xs"
                onClick={() => {
                  setCustomFen(null);
                  setCustomLastMove(null);
                  setShowingBestLine(false);
                  setRetryState("idle");
                }}
              >
                <RotateCcw className="w-3 h-3" /> Back to Game
              </Button>
            )}

            {liveEvalEnabled && liveEval && (
              <div className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                SF d{liveEval.depth}: {formatEvalScore(liveEval.cpWhite, liveEval.mateWhite)}{" "}
                {liveEval.bestUci ? `(${liveEval.bestUci})` : ""}
              </div>
            )}
          </div>
        </div>

        {/* Right: Rebranded Review Console */}
        <div className="flex flex-col gap-2 lg:h-[min(745px,calc(100vh-64px))]">
          {/* Compact Game Header */}
          <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] px-3 py-2 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Button asChild variant="outline" size="icon" className="size-7 shrink-0" title="Back to Games">
                  <Link href="/games" aria-label="Back to Games">
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </Link>
                </Button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <TimeControlIcon speed={meta.speed} size={16} />
                    <h1 className="font-heading font-bold text-xs">{speedLabel(meta.speed)}</h1>
                    <Badge
                      variant={meta.result === "win" ? "success" : meta.result === "loss" ? "destructive" : "secondary"}
                      className="uppercase text-[10px] py-0"
                    >
                      {meta.result} ({statusLabel(meta.status)})
                    </Badge>
                  </div>
                  {meta.opening_name && (
                    <div className="text-[10px] text-muted-foreground truncate">
                      {meta.opening_eco && <span className="font-mono text-foreground/80 mr-1">{meta.opening_eco}</span>}
                      {meta.opening_name}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant={liveEvalEnabled ? "default" : "outline"}
                size="xs"
                onClick={() => setLiveEvalEnabled((v) => !v)}
                className={
                  liveEvalEnabled
                    ? "bg-primary/20 border border-primary/60 text-amber-800 dark:text-amber-200 hover:bg-primary/25 flex-1"
                    : "flex-1"
                }
              >
                <Cpu className="w-3 h-3" />
                Live {liveEvalEnabled ? "ON" : "OFF"}
              </Button>
              <Button asChild variant="outline" size="xs" className="flex-1">
                <Link href={`/analysis?fen=${encodeURIComponent(displayedFen)}&orientation=${orientation}`}>
                  <Microscope className="w-3 h-3" />
                  Analyze
                </Link>
              </Button>
              <Button asChild variant="outline" size="xs">
                <a href={`https://lichess.org/${meta.id}`} target="_blank" rel="noopener noreferrer" title="Open on Lichess">
                  Lichess <ExternalLink className="w-3 h-3" />
                </a>
              </Button>
            </div>
          </div>

          <CoachPanel
            move={activeMove}
            hasAnalysis={meta.has_analysis}
            retryState={retryState}
            onStartRetry={handleStartRetry}
            onCancelRetry={handleCancelRetry}
            onShowBestLine={handleShowBestLine}
            showingBestLine={showingBestLine}
            onRunStockfish={() => void handleRunStockfish()}
            onCancelStockfish={handleCancelStockfish}
            stockfishProgress={stockfishProgress}
            isTurningPoint={activeMove?.ply !== undefined && activeMove.ply === meta.turning_point_ply}
            patternType={
              activeMove ? (patterns.find((p) => p.ply === activeMove.ply)?.pattern_type ?? null) : null
            }
          />

          <EvalGraph
            moves={moves}
            activePly={ply}
            onSelectPly={goToPly}
            middleBoundary={analyzed.division?.middle}
            endBoundary={analyzed.division?.end}
            height={100}
          />

          <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] overflow-hidden flex flex-col flex-1 min-h-[210px]">
            <div className="p-1.5 border-b border-border bg-muted/30 shrink-0">
              <Tabs value={rightTab} onValueChange={(v) => setRightTab(v as "moves" | "report")} className="w-full">
                <TabsList className="w-full grid grid-cols-2 h-8">
                  <TabsTrigger value="moves" className="text-[11px]">Moves ({moves.length})</TabsTrigger>
                  <TabsTrigger value="report" className="text-[11px]">Game Report</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {rightTab === "moves" ? (
              <div className="overflow-y-auto flex-1 divide-y divide-border/50 text-xs font-mono">
                {moveRows.map((row) => (
                  <div key={row.num} className="grid grid-cols-[36px_1fr_1fr] items-stretch">
                    <div className="text-muted-foreground bg-muted/40 flex items-center justify-center tabular-nums">
                      {row.num}.
                    </div>
                    {[row.white, row.black].map((m, idx) =>
                      m ? (
                        <button
                          key={m.ply}
                          ref={m.ply === ply ? activeMoveBtnRef : undefined}
                          onClick={() => goToPly(m.ply)}
                          className={`px-2 py-1.5 flex items-center justify-between gap-1 text-left cursor-pointer transition-colors ${
                            m.ply === ply
                              ? "bg-primary/20 text-foreground font-bold ring-1 ring-inset ring-primary/50"
                              : "hover:bg-muted/50 text-foreground/90"
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {m.classification ? (
                              <MoveBadge classification={m.classification} size="xs" showLabel={false} />
                            ) : (
                              <span className="w-4" />
                            )}
                            <span className="truncate">{m.san}</span>
                            {m.ply === meta.turning_point_ply && (
                              <SpecialChessBadge type="critical" size="xs" showLabel={false} />
                            )}
                            {m.san.endsWith("#") && (
                              <SpecialChessBadge
                                type={m.color === "white" ? "checkmate_dark" : "checkmate_light"}
                                size="xs"
                                showLabel={false}
                              />
                            )}
                          </span>
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            {m.evalAfterCp !== null || m.mateAfter !== null
                              ? formatEvalScore(m.evalAfterCp, m.mateAfter)
                              : m.timeSpentSec !== null
                                ? `${m.timeSpentSec}s`
                                : ""}
                          </span>
                        </button>
                      ) : (
                        <div key={`empty-${row.num}-${idx}`} />
                      )
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-y-auto flex-1 p-3.5 space-y-4 text-xs">
                {/* Accuracy & Est Rating */}
                <div className="grid grid-cols-3 gap-2 text-center items-center">
                  <div className="rounded-xl border border-border bg-panel p-2.5">
                    <div className="text-[10px] text-muted-foreground truncate">{whiteName}</div>
                    <div className="text-xl font-bold tabular-nums text-foreground">
                      {analyzed.whiteAccuracy !== null ? `${analyzed.whiteAccuracy}%` : "—"}
                    </div>
                    {analyzed.whiteEstimatedRating && (
                      <div className="text-[10px] text-brand">Est {analyzed.whiteEstimatedRating}</div>
                    )}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold space-y-1">
                    <div>Accuracy</div>
                    <div className="text-[9px] font-normal">{analyzed.analysisSource}</div>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => void handleRunStockfish()}
                      disabled={stockfishProgress !== null}
                      className="h-5 px-1.5 text-[9px] normal-case tracking-normal"
                      title="Re-analyze this game with Contempt=0 MultiPV-2 Stockfish WASM"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Re-analyze
                    </Button>
                  </div>
                  <div className="rounded-xl border border-border bg-panel p-2.5">
                    <div className="text-[10px] text-muted-foreground truncate">{blackName}</div>
                    <div className="text-xl font-bold tabular-nums text-foreground">
                      {analyzed.blackAccuracy !== null ? `${analyzed.blackAccuracy}%` : "—"}
                    </div>
                    {analyzed.blackEstimatedRating && (
                      <div className="text-[10px] text-brand">Est {analyzed.blackEstimatedRating}</div>
                    )}
                  </div>
                </div>

                {/* Phase Accuracy */}
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                    Phase Accuracy (W / B)
                  </div>
                  <div className="space-y-1.5">
                    {(["opening", "middlegame", "endgame"] as const).map((ph) => (
                      <div key={ph} className="grid grid-cols-[1fr_90px_1fr] items-center bg-muted/60 border border-border/50 px-2.5 py-1.5 rounded">
                        <span className="tabular-nums font-medium">
                          {analyzed.whitePhases[ph] !== null ? `${analyzed.whitePhases[ph]}%` : "—"}
                        </span>
                        <span className="text-center text-muted-foreground capitalize">{ph}</span>
                        <span className="text-right tabular-nums font-medium">
                          {analyzed.blackPhases[ph] !== null ? `${analyzed.blackPhases[ph]}%` : "—"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 10 Badge Breakdown */}
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                    Move Quality Breakdown
                  </div>
                  <div className="space-y-1">
                    {BADGE_ORDER.map((cls) => {
                      const cfg = BADGE_CONFIG[cls];
                      const wCount = (analyzed.whiteBadges as Partial<BadgeCounts>)?.[cls] ?? 0;
                      const bCount = (analyzed.blackBadges as Partial<BadgeCounts>)?.[cls] ?? 0;
                      if ((cls === "forced" || cls === "interesting") && wCount === 0 && bCount === 0) {
                        return null;
                      }
                      return (
                        <div key={cls} className="grid grid-cols-[40px_1fr_40px] items-center px-2 py-1 rounded hover:bg-muted/50">
                          <span
                            className={`tabular-nums font-semibold ${wCount === 0 ? "text-muted-foreground opacity-50" : ""}`}
                            style={wCount > 0 ? { color: cfg.color } : undefined}
                          >
                            {wCount}
                          </span>
                          <div className="flex items-center justify-center gap-1.5">
                            <MoveBadge classification={cls} size="sm" />
                          </div>
                          <span
                            className={`text-right tabular-nums font-semibold ${bCount === 0 ? "text-muted-foreground opacity-50" : ""}`}
                            style={bCount > 0 ? { color: cfg.color } : undefined}
                          >
                            {bCount}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Loss Diagnosis */}
                {analyzed.lossDiagnosis?.summary && (
                  <div className="p-2.5 rounded bg-red-500/10 border border-red-500/35">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-red-700 dark:text-red-300 mb-0.5">
                      <SpecialChessBadge type="critical" size="xs" showLabel={false} />
                      <span>Loss Diagnosis · {meta.loss_reason_label}</span>
                    </div>
                    <p className="text-xs text-foreground/90">{analyzed.lossDiagnosis.summary}</p>
                    {meta.turning_point_ply !== null && (
                      <button
                        onClick={() => goToPly(meta.turning_point_ply!)}
                        className="mt-1.5 text-[11px] text-brand hover:underline cursor-pointer"
                      >
                        Jump to turning point (ply {meta.turning_point_ply + 1}) →
                      </button>
                    )}
                  </div>
                )}

                {/* Patterns Detected in this game */}
                {patterns.length > 0 && (
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                      Patterns in This Game ({patterns.length})
                    </div>
                    <div className="space-y-1.5">
                      {patterns.map((p, i) => (
                        <button
                          key={p.id ?? i}
                          onClick={() => goToPly(p.ply)}
                          className="w-full text-left p-2 rounded bg-background border border-border hover:border-brand cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-brand min-w-0">
                              <SpecialChessBadge
                                type={patternToSpecialBadge(p.pattern_type)}
                                size="xs"
                                showLabel={false}
                              />
                              <span className="truncate">{p.label ?? p.pattern_type}</span>
                            </span>
                            <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                              m{Math.floor(p.ply / 2) + 1} · {p.played_san}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-snug">{p.explanation}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Trades in this game */}
                {trades.length > 0 && (
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                      Piece Trades in This Game ({trades.length})
                    </div>
                    <div className="space-y-1.5">
                      {trades.map((t, i) => (
                        <button
                          key={t.id ?? i}
                          onClick={() => goToPly(t.ply)}
                          className="w-full text-left p-2 rounded bg-background border border-border hover:border-blue-500 cursor-pointer"
                        >
                          <div className="flex items-center justify-between mb-0.5">
                            <span className="font-semibold">{t.trade_label ?? t.trade_type}</span>
                            <span
                              className={`text-[10px] font-bold uppercase ${
                                t.quality === "good"
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : t.quality === "neutral"
                                    ? "text-muted-foreground"
                                    : "text-red-600 dark:text-red-400"
                              }`}
                            >
                              {t.quality} ({t.eval_delta_cp >= 0 ? "+" : ""}
                              {(t.eval_delta_cp / 100).toFixed(2)})
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-snug">{t.explanation}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
