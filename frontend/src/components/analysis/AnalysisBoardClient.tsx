"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import {
  ArrowUp,
  BarChart3,
  BookOpen,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Cpu,
  Eye,
  FlipVertical2,
  GitBranch,
  RotateCcw,
  Settings,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { apiGet } from "@/lib/api";
import { playChessSound, playMoveAudio } from "@/lib/chessAudio";
import { useFilters, useSettings } from "@/lib/context";
import { formatEvalScore } from "@/lib/format";
import {
  createTree,
  deleteBranch,
  exportPgn,
  flipFenTurnForThreat,
  formatPvWithMoveNumbers,
  getEndNodeId,
  getMainChildId,
  getMaterialSummary,
  getParentId,
  getStartNodeId,
  loadFen,
  loadPgn,
  playMove,
  playUciSequence,
  promoteVariation,
  START_FEN,
  type AnalysisTree,
  type MoveNode,
} from "@/lib/moveTree";
import { ChessBoard, type BoardArrow } from "@/components/chess/ChessBoard";
import { EvalBar } from "@/components/chess/EvalBar";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { StockfishClient, type MultiPvLine, type MultiPvResult } from "@/components/review/StockfishRunner";
import { AnalysisGameReport } from "@/components/analysis/AnalysisGameReport";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/ui/expandable-panel";
import { cn } from "@/lib/utils";

interface CloudEvalPv {
  moves: string;
  cp?: number;
  mate?: number;
}

interface CloudEvalApiResponse {
  source: "cache" | "lichess" | "none" | "error";
  data: {
    fen?: string;
    knodes?: number;
    depth?: number;
    pvs?: CloudEvalPv[];
  } | null;
}

interface BookMoveItem {
  san: string;
  uci: string;
  fenAfter: string;
  isUserMove: boolean;
  games: number;
  share: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  avgEvalAfterCp: number | null;
  avgCpLoss: number | null;
}

interface OpeningsTreeResponse {
  color: "white" | "black";
  treeFen: string;
  treeMoves: BookMoveItem[];
}

const STUDY_PRESETS: Array<{ label: string; fen: string }> = [
  { label: "Starting Position", fen: START_FEN },
  {
    label: "Sicilian Najdorf",
    fen: "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6",
  },
  {
    label: "Queen's Gambit Declined",
    fen: "rnbqkb1r/ppp2ppp/4pn2/3p4/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 0 4",
  },
  {
    label: "Ruy Lopez Morphy",
    fen: "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4",
  },
  {
    label: "King & Pawn Endgame",
    fen: "8/5pk1/6p1/3P4/8/5K2/6PP/8 w - - 0 1",
  },
];

function evalPillClasses(cp: number | null, mate: number | null): string {
  if (typeof mate === "number" && mate !== 0) {
    return mate > 0
      ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
      : "bg-red-500/20 text-red-700 dark:text-red-300 border-red-500/40";
  }
  const val = cp ?? 0;
  if (val >= 120) return "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/35";
  if (val <= -120) return "bg-red-500/20 text-red-700 dark:text-red-300 border-red-500/35";
  return "bg-secondary text-foreground border-border";
}

function pvUciToSanSafe(fen: string, pvUci: string[], limit = 10): string[] {
  const out: string[] = [];
  try {
    const chess = new Chess(fen);
    for (const u of pvUci.slice(0, limit)) {
      if (!u || u.length < 4) break;
      const mv = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!mv) break;
      out.push(mv.san);
    }
  } catch {
    // stop cleanly
  }
  return out;
}

function isNodeInVariation(tree: AnalysisTree, nodeId: string): boolean {
  let curId = nodeId;
  while (curId !== tree.rootId) {
    const n = tree.nodes[curId];
    if (!n || !n.parentId) return false;
    const p = tree.nodes[n.parentId];
    if (!p) return false;
    if (p.children.indexOf(curId) > 0) return true;
    curId = p.id;
  }
  return false;
}

function formatNps(nps: number): string {
  if (!nps || nps <= 0) return "";
  if (nps >= 1_000_000) return `${(nps / 1_000_000).toFixed(1)} MN/s`;
  if (nps >= 1_000) return `${Math.round(nps / 1_000)} kN/s`;
  return `${nps} N/s`;
}

function VariationLine({
  tree,
  startNodeId,
  activeNodeId,
  onSelect,
  depth = 0,
}: {
  tree: AnalysisTree;
  startNodeId: string;
  activeNodeId: string;
  onSelect: (id: string) => void;
  depth?: number;
}) {
  const elements: React.ReactNode[] = [];
  let curId: string | undefined = startNodeId;
  let needNum = true;

  while (curId) {
    const node: MoveNode | undefined = tree.nodes[curId];
    if (!node || !node.san) break;

    const isActive = node.id === activeNodeId;
    const prefix =
      node.color === "white"
        ? `${node.moveNumber}. `
        : needNum
          ? `${node.moveNumber}... `
          : "";

    elements.push(
      <button
        key={node.id}
        type="button"
        onClick={() => onSelect(node.id)}
        className={cn(
          "px-1 py-0.5 rounded font-mono text-[11px] cursor-pointer transition-colors",
          isActive
            ? "bg-primary/25 text-amber-900 dark:text-amber-200 ring-1 ring-inset ring-primary/55 font-bold"
            : "hover:bg-accent text-foreground/85"
        )}
      >
        {prefix && <span className="text-muted-foreground font-normal">{prefix}</span>}
        {node.san}
      </button>
    );

    const parent: MoveNode | null = node.parentId ? tree.nodes[node.parentId] : null;
    if (parent && parent.children.length > 1 && parent.children[0] === node.id) {
      for (let i = 1; i < parent.children.length; i++) {
        const varId = parent.children[i];
        elements.push(
          <span
            key={`var-${varId}`}
            className="inline-flex flex-wrap items-center gap-0.5 mx-1 px-1.5 py-0.5 rounded bg-muted/60 border border-border/70 text-[11px]"
          >
            <span className="text-muted-foreground">(</span>
            <VariationLine
              tree={tree}
              startNodeId={varId}
              activeNodeId={activeNodeId}
              onSelect={onSelect}
              depth={depth + 1}
            />
            <span className="text-muted-foreground">)</span>
          </span>
        );
      }
      needNum = node.color === "white";
    } else {
      needNum = false;
    }

    curId = node.children[0];
  }

  return <>{elements}</>;
}

export function AnalysisBoardClient({
  initialFen,
  initialPgn,
  initialOrientation = "white",
}: {
  initialFen?: string;
  initialPgn?: string;
  initialOrientation?: "white" | "black";
}) {
  const { username } = useFilters();
  const { settings, updateSettings, setSettingsOpen } = useSettings();
  const soundOptsRef = useRef({ enabled: settings.soundEnabled, volume: settings.soundVolume });
  soundOptsRef.current = { enabled: settings.soundEnabled, volume: settings.soundVolume };

  const initialState = useMemo(() => {
    if (initialPgn && initialPgn.trim()) {
      const parsed = loadPgn(initialPgn);
      if (parsed.ok) return { tree: parsed.tree, nodeId: parsed.lastNodeId };
    }
    if (initialFen && initialFen.trim()) {
      const parsed = loadFen(initialFen);
      if (parsed.ok) return { tree: parsed.tree, nodeId: parsed.tree.rootId };
    }
    const base = createTree(START_FEN);
    return { tree: base, nodeId: base.rootId };
  }, [initialFen, initialPgn]);

  const [tree, setTree] = useState<AnalysisTree>(initialState.tree);
  const [activeNodeId, setActiveNodeId] = useState<string>(initialState.nodeId);
  const [orientation, setOrientation] = useState<"white" | "black">(initialOrientation);

  // Analysis Controls
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [cloudEnabled, setCloudEnabled] = useState(true);
  const [showArrows, setShowArrows] = useState(true);
  const [showThreat, setShowThreat] = useState(false);
  const [multiPvCount, setMultiPvCount] = useState(settings.defaultMultiPv);
  const [targetDepth, setTargetDepth] = useState(settings.defaultDepth);

  useEffect(() => {
    setMultiPvCount(settings.defaultMultiPv);
  }, [settings.defaultMultiPv]);

  useEffect(() => {
    setTargetDepth(settings.defaultDepth);
  }, [settings.defaultDepth]);
  const [hoveredPvIdx, setHoveredPvIdx] = useState<number | null>(null);
  const [rightTab, setRightTab] = useState<"moves" | "report" | "book" | "fen">("moves");

  // Engine & Cloud state
  const sfRef = useRef<StockfishClient | null>(null);
  const threatSfRef = useRef<StockfishClient | null>(null);
  const [engineResult, setEngineResult] = useState<MultiPvResult | null>(null);
  const [engineSearching, setEngineSearching] = useState(false);
  const [cloudResult, setCloudResult] = useState<{
    fen: string;
    depth: number;
    knodes: number;
    lines: MultiPvLine[];
  } | null>(null);
  const [threatResult, setThreatResult] = useState<{
    fen: string;
    legal: boolean;
    cpWhite: number | null;
    mateWhite: number | null;
    bestUci: string | null;
    pvSan: string[];
  } | null>(null);

  // Book state
  const [bookSide, setBookSide] = useState<"white" | "black">(initialOrientation);
  const [bookMoves, setBookMoves] = useState<BookMoveItem[]>([]);
  const [bookLoading, setBookLoading] = useState(false);

  // FEN / PGN inputs
  const [fenDraft, setFenDraft] = useState(initialState.tree.nodes[initialState.nodeId].fen);
  const [fenError, setFenError] = useState<string | null>(null);
  const [pgnDraft, setPgnDraft] = useState("");
  const [pgnError, setPgnError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"fen" | "pgn" | null>(null);

  const wheelLockRef = useRef(0);

  const activeNode = tree.nodes[activeNodeId] ?? tree.nodes[tree.rootId];
  const activeFen = activeNode.fen;
  const activeLastMove: [string, string] | null =
    activeNode.from && activeNode.to ? [activeNode.from, activeNode.to] : null;

  const positionStatus = useMemo(() => {
    try {
      const c = new Chess(activeFen);
      const turn: "white" | "black" = c.turn() === "w" ? "white" : "black";
      if (c.isCheckmate()) {
        return {
          turn,
          terminal: true,
          label: `Checkmate · ${turn === "white" ? "Black" : "White"} wins`,
          tone: "danger" as const,
          cpWhite: null,
          mateWhite: turn === "white" ? -1 : 1,
        };
      }
      if (c.isStalemate()) {
        return { turn, terminal: true, label: "Stalemate · Draw", tone: "neutral" as const, cpWhite: 0, mateWhite: null };
      }
      if (c.isDraw()) {
        return { turn, terminal: true, label: "Draw", tone: "neutral" as const, cpWhite: 0, mateWhite: null };
      }
      if (c.isCheck()) {
        return { turn, terminal: false, label: "Check", tone: "warning" as const, cpWhite: null, mateWhite: null };
      }
      return { turn, terminal: false, label: null, tone: "neutral" as const, cpWhite: null, mateWhite: null };
    } catch {
      return { turn: "white" as const, terminal: false, label: null, tone: "neutral" as const, cpWhite: null, mateWhite: null };
    }
  }, [activeFen]);

  const material = useMemo(() => getMaterialSummary(activeFen), [activeFen]);
  const exportedPgn = useMemo(() => exportPgn(tree), [tree]);

  useEffect(() => {
    setFenDraft(activeFen);
    setFenError(null);
  }, [activeFen]);

  useEffect(() => {
    if (rightTab === "fen") {
      setPgnDraft(exportedPgn);
    }
  }, [exportedPgn, rightTab]);

  useEffect(() => {
    return () => {
      sfRef.current?.destroy();
      threatSfRef.current?.destroy();
    };
  }, []);

  // Debounced Lichess Cloud Eval lookup
  useEffect(() => {
    if (!cloudEnabled || !engineEnabled || positionStatus.terminal) {
      setCloudResult(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      apiGet<CloudEvalApiResponse>(`/api/cloud-eval?fen=${encodeURIComponent(activeFen)}`, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          if (!res.data || !Array.isArray(res.data.pvs) || res.data.pvs.length === 0) {
            setCloudResult(null);
            return;
          }
          const lines: MultiPvLine[] = res.data.pvs.slice(0, multiPvCount).map((pv, idx) => {
            const pvUci = (pv.moves || "").trim().split(/\s+/).filter(Boolean).slice(0, 12);
            return {
              multipv: idx + 1,
              cpWhite: typeof pv.mate === "number" ? null : (typeof pv.cp === "number" ? pv.cp : null),
              mateWhite: typeof pv.mate === "number" ? pv.mate : null,
              bestUci: pvUci[0] ?? null,
              pvUci,
              pvSan: pvUciToSanSafe(activeFen, pvUci, 12),
              depth: res.data?.depth ?? 0,
            };
          });
          setCloudResult({
            fen: activeFen,
            depth: res.data.depth ?? 0,
            knodes: res.data.knodes ?? 0,
            lines,
          });
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setCloudResult(null);
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [activeFen, cloudEnabled, engineEnabled, multiPvCount, positionStatus.terminal]);

  // Local Stockfish MultiPV analysis
  useEffect(() => {
    if (!engineEnabled || positionStatus.terminal) {
      sfRef.current?.cancel();
      setEngineSearching(false);
      if (positionStatus.terminal) setEngineResult(null);
      return;
    }
    if (!sfRef.current) {
      sfRef.current = new StockfishClient(undefined, 1);
    }
    let cancelled = false;
    setEngineSearching(true);
    setHoveredPvIdx(null);

    void sfRef.current
      .analyzePosition(activeFen, {
        depth: targetDepth,
        multiPv: multiPvCount,
        onUpdate: (snap) => {
          if (!cancelled) {
            setEngineResult(snap);
            if (snap.done) setEngineSearching(false);
          }
        },
      })
      .then((finalRes) => {
        if (!cancelled) {
          if (finalRes.lines.length > 0) setEngineResult(finalRes);
          setEngineSearching(false);
        }
      })
      .catch(() => {
        if (!cancelled) setEngineSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeFen, engineEnabled, multiPvCount, targetDepth, positionStatus.terminal]);

  // Threat Mode (runs on a separate single-worker Stockfish slot so it never cancels main MultiPV)
  useEffect(() => {
    if (!showThreat) {
      threatSfRef.current?.cancel();
      setThreatResult(null);
      return;
    }
    const flipped = flipFenTurnForThreat(activeFen);
    if (!flipped) {
      threatSfRef.current?.cancel();
      setThreatResult({ fen: activeFen, legal: false, cpWhite: null, mateWhite: null, bestUci: null, pvSan: [] });
      return;
    }
    if (!threatSfRef.current) {
      threatSfRef.current = new StockfishClient(undefined, 1);
    }
    let cancelled = false;
    void threatSfRef.current
      .evaluateFen(flipped, Math.min(12, targetDepth))
      .then((res) => {
        if (cancelled) return;
        setThreatResult({
          fen: activeFen,
          legal: true,
          cpWhite: res.cpWhite,
          mateWhite: res.mateWhite,
          bestUci: res.bestUci,
          pvSan: pvUciToSanSafe(flipped, res.pvUci, 6),
        });
      })
      .catch(() => {
        if (!cancelled) setThreatResult(null);
      });

    return () => {
      cancelled = true;
    };
  }, [showThreat, activeFen, targetDepth]);

  // My Book tab fetch
  useEffect(() => {
    if (rightTab !== "book") return;
    const ctrl = new AbortController();
    setBookLoading(true);
    apiGet<OpeningsTreeResponse>(
      `/api/users/${encodeURIComponent(username)}/openings?side=${bookSide}&fen=${encodeURIComponent(activeFen)}`,
      ctrl.signal
    )
      .then((res) => {
        if (!ctrl.signal.aborted) setBookMoves(res.treeMoves ?? []);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setBookMoves([]);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBookLoading(false);
      });
    return () => ctrl.abort();
  }, [rightTab, username, bookSide, activeFen]);

  // Decide which PV lines to display (prefer Cloud Eval when it matches FEN & has deeper depth)
  const activeCloud = cloudResult && cloudResult.fen === activeFen ? cloudResult : null;
  const activeLocal = engineResult && engineResult.fen === activeFen ? engineResult : null;
  const usingCloud = Boolean(
    activeCloud && (!activeLocal || activeCloud.depth >= activeLocal.depth)
  );
  const displayedLines: MultiPvLine[] = usingCloud
    ? (activeCloud?.lines ?? [])
    : (activeLocal?.lines ?? []);
  const topLine = displayedLines[0] ?? null;

  const evalForBar = useMemo(() => {
    if (positionStatus.terminal) {
      return { cp: positionStatus.cpWhite, mate: positionStatus.mateWhite };
    }
    if (topLine) {
      return { cp: topLine.cpWhite, mate: topLine.mateWhite };
    }
    return { cp: 0, mate: null };
  }, [positionStatus, topLine]);

  const arrows: BoardArrow[] = useMemo(() => {
    const list: BoardArrow[] = [];
    if (showArrows && engineEnabled && displayedLines.length > 0) {
      displayedLines.slice(0, 3).forEach((line, idx) => {
        if (!line.bestUci || line.bestUci.length < 4) return;
        const isHovered = hoveredPvIdx === idx;
        const brush: BoardArrow["brush"] = isHovered
          ? "blue"
          : idx === 0
            ? "green"
            : idx === 1
              ? "paleGreen"
              : "paleBlue";
        list.push({ orig: line.bestUci.slice(0, 2), dest: line.bestUci.slice(2, 4), brush });
      });
    }
    if (showThreat && threatResult?.fen === activeFen && threatResult.bestUci && threatResult.bestUci.length >= 4) {
      list.push({
        orig: threatResult.bestUci.slice(0, 2),
        dest: threatResult.bestUci.slice(2, 4),
        brush: "red",
      });
    }
    return list;
  }, [showArrows, engineEnabled, displayedLines, hoveredPvIdx, showThreat, threatResult, activeFen]);

  // Tree navigation handlers
  const playNodeSound = useCallback((san?: string | null) => {
    const opts = soundOptsRef.current;
    if (san) {
      playMoveAudio({ san }, opts);
    } else {
      playChessSound("move", opts);
    }
  }, []);

  const selectNode = useCallback(
    (id: string) => {
      if (id === activeNodeId) return;
      setActiveNodeId(id);
      playNodeSound(tree.nodes[id]?.san ?? null);
    },
    [activeNodeId, tree, playNodeSound]
  );

  const goStart = useCallback(() => {
    const target = getStartNodeId(tree);
    if (target !== activeNodeId) {
      setActiveNodeId(target);
      playChessSound("move", soundOptsRef.current);
    }
  }, [tree, activeNodeId]);
  const goPrev = useCallback(() => {
    const p = getParentId(tree, activeNodeId);
    if (p) {
      setActiveNodeId(p);
      playNodeSound(tree.nodes[p]?.san ?? null);
    }
  }, [tree, activeNodeId, playNodeSound]);
  const goNext = useCallback(() => {
    const c = getMainChildId(tree, activeNodeId);
    if (c) {
      setActiveNodeId(c);
      playNodeSound(tree.nodes[c]?.san ?? null);
    }
  }, [tree, activeNodeId, playNodeSound]);
  const goEnd = useCallback(() => {
    const target = getEndNodeId(tree, activeNodeId);
    if (target !== activeNodeId) {
      setActiveNodeId(target);
      playNodeSound(tree.nodes[target]?.san ?? null);
    }
  }, [tree, activeNodeId, playNodeSound]);

  const handleBoardMove = useCallback(
    (from: string, to: string, san: string, uci: string) => {
      const res = playMove(tree, activeNodeId, { from, to, promotion: uci[4] });
      if (res) {
        setTree(res.tree);
        setActiveNodeId(res.nodeId);
        playMoveAudio({ san }, soundOptsRef.current);
      }
    },
    [tree, activeNodeId]
  );

  const handlePlaySan = useCallback(
    (san: string) => {
      const res = playMove(tree, activeNodeId, san);
      if (res) {
        setTree(res.tree);
        setActiveNodeId(res.nodeId);
        playMoveAudio({ san: res.tree.nodes[res.nodeId]?.san ?? san }, soundOptsRef.current);
      }
    },
    [tree, activeNodeId]
  );

  const handlePlayPvUpTo = useCallback(
    (line: MultiPvLine, plyOffset: number) => {
      const seq = line.pvUci.slice(0, plyOffset + 1);
      if (seq.length === 0) return;
      const res = playUciSequence(tree, activeNodeId, seq);
      setTree(res.tree);
      setActiveNodeId(res.nodeId);
      playNodeSound(res.tree.nodes[res.nodeId]?.san ?? null);
    },
    [tree, activeNodeId, playNodeSound]
  );

  const handlePromote = useCallback(() => {
    setTree((t) => promoteVariation(t, activeNodeId));
  }, [activeNodeId]);

  const handleDeleteBranch = useCallback(() => {
    if (activeNodeId === tree.rootId) return;
    const res = deleteBranch(tree, activeNodeId);
    setTree(res.tree);
    setActiveNodeId(res.nextActiveId);
  }, [tree, activeNodeId]);

  const handleReset = useCallback(() => {
    const fresh = createTree(START_FEN);
    setTree(fresh);
    setActiveNodeId(fresh.rootId);
    setFenError(null);
    setPgnError(null);
  }, []);

  const handleLoadFen = () => {
    const res = loadFen(fenDraft);
    if (!res.ok) {
      setFenError(res.error);
      return;
    }
    setFenError(null);
    setTree(res.tree);
    setActiveNodeId(res.tree.rootId);
  };

  const handleLoadPgn = () => {
    const res = loadPgn(pgnDraft);
    if (!res.ok) {
      setPgnError(res.error);
      return;
    }
    setPgnError(null);
    setTree(res.tree);
    setActiveNodeId(res.lastNodeId);
  };

  const handleCopy = async (kind: "fen" | "pgn", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey((k) => (k === kind ? null : k)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleBoardWheel = (e: React.WheelEvent) => {
    const now = Date.now();
    if (now - wheelLockRef.current < 80) return;
    wheelLockRef.current = now;
    if (e.deltaY > 0) {
      goNext();
    } else if (e.deltaY < 0) {
      goPrev();
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowUp" || e.key === "Home") {
        e.preventDefault();
        goStart();
      } else if (e.key === "ArrowDown" || e.key === "End") {
        e.preventDefault();
        goEnd();
      } else if (e.key === "f" || e.key === "F") {
        setOrientation((o) => (o === "white" ? "black" : "white"));
      } else if (e.key === "x" || e.key === "X") {
        setShowThreat((v) => !v);
      } else if (e.key === "l" || e.key === "L") {
        setEngineEnabled((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goPrev, goNext, goStart, goEnd]);

  // Build mainline 2-column rows for crisp Lichess-style move sheet (with inline sidelines!)
  const mainlineRows = useMemo(() => {
    const root = tree.nodes[tree.rootId];
    if (!root || root.children.length === 0) return [];
    const items: Array<{
      num: number;
      white?: MoveNode;
      black?: MoveNode;
      whiteVariations: string[];
      blackVariations: string[];
    }> = [];

    let curId: string | undefined = root.children[0];
    while (curId) {
      const node: MoveNode | undefined = tree.nodes[curId];
      if (!node || !node.san) break;
      const parent: MoveNode | null = node.parentId ? tree.nodes[node.parentId] : null;
      const sidelines =
        parent && parent.children.length > 1 && parent.children[0] === node.id
          ? parent.children.slice(1)
          : [];

      const lastRow = items[items.length - 1];
      if (node.color === "white") {
        items.push({
          num: node.moveNumber,
          white: node,
          whiteVariations: sidelines,
          blackVariations: [],
        });
      } else if (lastRow && lastRow.num === node.moveNumber && !lastRow.black) {
        lastRow.black = node;
        lastRow.blackVariations = sidelines;
      } else {
        items.push({
          num: node.moveNumber,
          black: node,
          whiteVariations: [],
          blackVariations: sidelines,
        });
      }
      curId = node.children[0];
    }
    return items;
  }, [tree]);

  const topColor: "white" | "black" = orientation === "white" ? "black" : "white";
  const bottomColor: "white" | "black" = orientation;
  const activeInVariation = isNodeInVariation(tree, activeNodeId);

  const SideStrip = ({ color }: { color: "white" | "black" }) => {
    const isTurn = positionStatus.turn === color && !positionStatus.terminal;
    const matDiff = color === "white" ? material.whiteDiff : material.blackDiff;
    const captured = color === "white" ? material.capturedByWhite : material.capturedByBlack;
    return (
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-card border border-border rounded-lg">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              "w-3.5 h-3.5 rounded-sm border shrink-0",
              color === "white"
                ? "bg-white border-neutral-400 dark:bg-[#f4f4f5] dark:border-border"
                : "bg-neutral-900 border-neutral-600 dark:bg-[#141414] dark:border-neutral-400/70"
            )}
          />
          <span className="text-xs font-semibold capitalize text-foreground">{color}</span>
          {isTurn && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="To move" />
          )}
          {captured.length > 0 && (
            <span className="text-[11px] leading-none text-muted-foreground tracking-tight truncate">
              {captured.slice(0, 12).join("")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {matDiff > 0 && (
            <span className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
              +{matDiff}
            </span>
          )}
          <span className="text-[10px] text-muted-foreground font-mono">
            {isTurn ? "to move" : ""}
          </span>
        </div>
      </div>
    );
  };

  const boardCardClass =
    settings.boardBorder === "framed"
      ? "rounded-[14px] p-[4px] gap-[4px] border border-border bg-panel dark:bg-[#282828] shadow-sm flex items-stretch"
      : settings.boardBorder === "minimal"
        ? "rounded-[10px] overflow-hidden border border-border bg-card shadow-none flex items-stretch"
        : "rounded-[12px] overflow-hidden border border-border bg-card shadow-sm flex items-stretch";

  return (
    <div className="max-w-[1260px] mx-auto w-full">
      <PageHeader
        title="Analysis Board"
        subtitle="MultiPV engine, variations & opening book."
        className="mb-2"
      />
      {/* Main Centered Split Layout — Full-Bleed Board First */}
      <div className="grid grid-cols-1 lg:grid-cols-[auto_minmax(360px,430px)] justify-center gap-3 items-start">
        {/* Left: Board Column (~18% larger, fits viewport cleanly) */}
        <div className="w-full lg:w-[min(660px,calc(100vh-146px))] mx-auto flex flex-col gap-1.5">
          <SideStrip color={topColor} />

          <div className={boardCardClass} onWheel={handleBoardWheel}>
            <EvalBar
              cpWhite={evalForBar.cp}
              mateWhite={evalForBar.mate}
              orientation={orientation}
              flush={settings.boardBorder !== "framed"}
            />
            <div className="flex-1 min-w-0">
              <ChessBoard
                fen={activeFen}
                orientation={orientation}
                lastMove={activeLastMove}
                arrows={arrows}
                interactive
                promotionPicker
                onMove={handleBoardMove}
                flush={settings.boardBorder !== "framed"}
              />
            </div>
          </div>

          <SideStrip color={bottomColor} />

          {/* Compact Controls */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="size-8" onClick={goStart} title="Start (↑)" aria-label="Start">
                <ChevronFirst className="w-4 h-4" />
              </Button>
              <Button variant="outline" size="icon" className="size-8" onClick={goPrev} title="Previous (←)" aria-label="Previous move">
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button variant="outline" size="icon" className="size-8" onClick={goNext} title="Next (→)" aria-label="Next move">
                <ChevronRight className="w-4 h-4" />
              </Button>
              <Button variant="outline" size="icon" className="size-8" onClick={goEnd} title="End (↓)" aria-label="End">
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
                onClick={handleReset}
                title="Reset to starting position"
                aria-label="Reset board"
              >
                <RotateCcw className="w-4 h-4" />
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
            <span className="text-[11px] text-muted-foreground hidden sm:inline">
              ←/→ step · F flip · X threat · L engine
            </span>
          </div>
        </div>

        {/* Right: Engine Lines + Branching Moves / My Book / FEN-PGN */}
        <div className="flex flex-col gap-2 lg:h-[min(745px,calc(100vh-64px))]">
          {/* Compact Engine Status & Controls */}
          <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <span className="font-heading text-xs font-semibold tracking-tight text-foreground">
                Engine &amp; Board
              </span>
              {positionStatus.label && (
                <Badge
                  variant={
                    positionStatus.tone === "danger"
                      ? "destructive"
                      : positionStatus.tone === "warning"
                        ? "outline"
                        : "secondary"
                  }
                  className={
                    positionStatus.tone === "warning"
                      ? "border-amber-500/40 text-amber-700 dark:text-amber-300 text-[10px] py-0"
                      : "text-[10px] py-0"
                  }
                >
                  {positionStatus.label}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant={showArrows ? "secondary" : "outline"}
                size="xs"
                onClick={() => setShowArrows((v) => !v)}
                title="Toggle engine arrows"
              >
                Arrows {showArrows ? "ON" : "OFF"}
              </Button>
              <Button
                variant={showThreat ? "default" : "outline"}
                size="xs"
                onClick={() => setShowThreat((v) => !v)}
                title="Show opponent threat (X)"
                className={
                  showThreat
                    ? "bg-red-500/20 border border-red-500/50 text-red-700 dark:text-red-300 hover:bg-red-500/25"
                    : undefined
                }
              >
                <Eye className="w-3 h-3" />
                Threat {showThreat ? "ON" : "OFF"}
              </Button>
            </div>
          </div>

          {/* Always-visible Engine Panel */}
          <Card className="overflow-hidden shrink-0">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border bg-muted/30">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={engineEnabled}
                  aria-label="Toggle Stockfish engine"
                  onClick={() => setEngineEnabled((v) => !v)}
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
                    engineEnabled
                      ? "bg-emerald-500/80 border-emerald-600/40"
                      : "bg-neutral-300 dark:bg-muted border-neutral-400/70 dark:border-border"
                  )}
                >
                  <span
                    className={cn(
                      "pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform",
                      engineEnabled ? "translate-x-4" : "translate-x-0.5"
                    )}
                  />
                </button>
                <div className="min-w-0 leading-tight">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    {usingCloud ? (
                      <Cloud className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    ) : (
                      <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                    <span className="truncate">
                      {!engineEnabled
                        ? "Engine paused"
                        : positionStatus.terminal
                          ? "Game over"
                          : usingCloud
                            ? `Cloud · d${activeCloud?.depth ?? 0}`
                            : `SF 10 · d${activeLocal?.depth ?? 0}${engineSearching ? "…" : ""}`}
                    </span>
                  </div>
                  {engineEnabled && !positionStatus.terminal && (
                    <div className="text-[10px] text-muted-foreground font-mono tabular-nums">
                      {usingCloud
                        ? `${Math.round((activeCloud?.knodes ?? 0) / 1000)}M nodes cached`
                        : activeLocal?.nps
                          ? `${formatNps(activeLocal.nps)} · ${Math.round(activeLocal.nodes / 1000)}k nodes`
                          : engineSearching
                            ? "Calculating..."
                            : "Ready"}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setCloudEnabled((v) => !v)}
                  title="Prefer Lichess Cloud Eval when available"
                  className={cn(
                    "px-1.5 py-0.5 rounded text-[10px] font-medium border cursor-pointer transition-colors",
                    cloudEnabled
                      ? "bg-blue-500/15 border-blue-500/40 text-blue-700 dark:text-blue-300"
                      : "border-border text-muted-foreground hover:text-foreground"
                  )}
                >
                  Cloud
                </button>
                <select
                  aria-label="Number of engine lines"
                  value={multiPvCount}
                  onChange={(e) => setMultiPvCount(Number(e.target.value))}
                  className="h-6 rounded bg-background border border-border px-1 text-[10px] font-mono text-foreground [&_option]:bg-card"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} PV
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Target engine depth"
                  value={targetDepth}
                  onChange={(e) => setTargetDepth(Number(e.target.value))}
                  className="h-6 rounded bg-background border border-border px-1 text-[10px] font-mono text-foreground [&_option]:bg-card"
                >
                  {[14, 18, 20, 22].map((d) => (
                    <option key={d} value={d}>
                      d{d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* MultiPV Lines */}
            <div className="divide-y divide-border/60">
              {!engineEnabled ? (
                <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                  Engine is off. Press <kbd className="px-1 py-0.5 rounded bg-muted font-mono text-[10px]">L</kbd> or flip the switch to analyze.
                </div>
              ) : positionStatus.terminal ? (
                <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                  {positionStatus.label}
                </div>
              ) : displayedLines.length === 0 ? (
                <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                  Evaluating position...
                </div>
              ) : (
                displayedLines.map((line, idx) => {
                  const formatted = formatPvWithMoveNumbers(activeFen, line.pvSan);
                  return (
                    <div
                      key={line.multipv}
                      onMouseEnter={() => setHoveredPvIdx(idx)}
                      onMouseLeave={() => setHoveredPvIdx(null)}
                      className={cn(
                        "flex items-start gap-2 px-2.5 py-2 text-xs transition-colors",
                        hoveredPvIdx === idx ? "bg-accent/50" : "hover:bg-muted/40"
                      )}
                    >
                      <span
                        className={cn(
                          "shrink-0 min-w-[46px] text-center font-mono text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded border",
                          evalPillClasses(line.cpWhite, line.mateWhite)
                        )}
                      >
                        {formatEvalScore(line.cpWhite, line.mateWhite)}
                      </span>
                      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 leading-snug min-w-0">
                        {formatted.map((tok) => (
                          <button
                            key={tok.plyOffset}
                            type="button"
                            onClick={() => handlePlayPvUpTo(line, tok.plyOffset)}
                            className="font-mono text-[11px] text-foreground/90 hover:text-amber-700 dark:hover:text-amber-300 hover:underline cursor-pointer"
                            title="Click to play this line on the board"
                          >
                            {tok.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Threat Banner */}
            {showThreat && threatResult && threatResult.fen === activeFen && (
              <div className="px-3 py-2 border-t border-red-500/30 bg-red-500/10 text-[11px] flex items-center gap-2">
                <Eye className="w-3.5 h-3.5 text-red-500 shrink-0" />
                {threatResult.legal ? (
                  <div className="min-w-0 truncate">
                    <span className="font-semibold text-red-700 dark:text-red-300 mr-1.5">Threat:</span>
                    <span className="font-mono text-foreground/90">
                      {threatResult.pvSan.length > 0 ? threatResult.pvSan.join(" ") : threatResult.bestUci ?? "None"}
                    </span>
                  </div>
                ) : (
                  <span className="text-muted-foreground">Threat mode unavailable while in check or game over.</span>
                )}
              </div>
            )}
          </Card>

          {/* 4-Tab Sidebar */}
          <Card className="overflow-hidden flex flex-col flex-1 min-h-[220px]">
            <div className="p-1.5 border-b border-border bg-muted/30 shrink-0">
              <Tabs
                value={rightTab}
                onValueChange={(v) => setRightTab(v as "moves" | "report" | "book" | "fen")}
                className="w-full"
              >
                <TabsList className="w-full grid grid-cols-4">
                  <TabsTrigger value="moves" className="gap-1">
                    <GitBranch className="w-3 h-3" />
                    Moves
                  </TabsTrigger>
                  <TabsTrigger value="report" className="gap-1">
                    <BarChart3 className="w-3 h-3" />
                    Report
                  </TabsTrigger>
                  <TabsTrigger value="book" className="gap-1">
                    <BookOpen className="w-3 h-3" />
                    My Book
                  </TabsTrigger>
                  <TabsTrigger value="fen">FEN / PGN</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {rightTab === "report" && (
              <AnalysisGameReport
                mainlineNodes={mainlineRows.flatMap((r) =>
                  [r.white, r.black].filter((n): n is MoveNode => Boolean(n))
                )}
                activeNodeId={activeNodeId}
                onSelectNode={selectNode}
              />
            )}

            {rightTab === "moves" && (
              <>
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-border/60 bg-background/50">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                    Variations
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={handlePromote}
                      disabled={!activeInVariation}
                      title="Promote variation to mainline"
                    >
                      <ArrowUp className="w-3 h-3" />
                      Promote
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={handleDeleteBranch}
                      disabled={activeNodeId === tree.rootId}
                      title="Delete from this move onward"
                    >
                      <Trash2 className="w-3 h-3 text-red-500" />
                      Delete
                    </Button>
                  </div>
                </div>
                <div className="overflow-y-auto flex-1 divide-y divide-border/40 text-xs font-mono">
                  {mainlineRows.length === 0 ? (
                    <div className="p-6 text-center text-xs font-sans text-muted-foreground">
                      Make a move on the board, click a Stockfish line, or load a FEN/PGN to begin analyzing.
                    </div>
                  ) : (
                    mainlineRows.map((row) => (
                      <div key={`${row.num}-${row.white?.id ?? row.black?.id}`}>
                        <div className="grid grid-cols-[36px_1fr_1fr] items-stretch">
                          <div className="text-muted-foreground bg-muted/40 flex items-center justify-center tabular-nums">
                            {row.num}.
                          </div>
                          {row.white ? (
                            <button
                              type="button"
                              onClick={() => selectNode(row.white!.id)}
                              className={cn(
                                "px-2.5 py-1.5 text-left cursor-pointer transition-colors",
                                row.white.id === activeNodeId
                                  ? "bg-primary/20 text-foreground font-bold ring-1 ring-inset ring-primary/50"
                                  : "hover:bg-muted/50 text-foreground/90"
                              )}
                            >
                              {row.white.san}
                            </button>
                          ) : (
                            <div className="px-2.5 py-1.5 text-muted-foreground">…</div>
                          )}
                          {row.black ? (
                            <button
                              type="button"
                              onClick={() => selectNode(row.black!.id)}
                              className={cn(
                                "px-2.5 py-1.5 text-left cursor-pointer transition-colors",
                                row.black.id === activeNodeId
                                  ? "bg-primary/20 text-foreground font-bold ring-1 ring-inset ring-primary/50"
                                  : "hover:bg-muted/50 text-foreground/90"
                              )}
                            >
                              {row.black.san}
                            </button>
                          ) : (
                            <div />
                          )}
                        </div>
                        {(row.whiteVariations.length > 0 || row.blackVariations.length > 0) && (
                          <div className="px-3 py-1.5 bg-muted/25 border-t border-border/30 space-y-1">
                            {row.whiteVariations.map((varId) => (
                              <div key={varId} className="flex flex-wrap items-center gap-0.5 pl-2 border-l-2 border-border">
                                <VariationLine
                                  tree={tree}
                                  startNodeId={varId}
                                  activeNodeId={activeNodeId}
                                  onSelect={selectNode}
                                />
                              </div>
                            ))}
                            {row.blackVariations.map((varId) => (
                              <div key={varId} className="flex flex-wrap items-center gap-0.5 pl-2 border-l-2 border-border">
                                <VariationLine
                                  tree={tree}
                                  startNodeId={varId}
                                  activeNodeId={activeNodeId}
                                  onSelect={selectNode}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}

            {rightTab === "book" && (
              <div className="overflow-y-auto flex-1 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground truncate">
                    {username}&apos;s games
                  </span>
                  <div className="flex items-center gap-0.5 bg-muted border border-border rounded-md p-0.5">
                    {(["white", "black"] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => setBookSide(side)}
                        className={cn(
                          "px-2 py-0.5 rounded text-[10px] font-medium capitalize cursor-pointer transition-colors",
                          bookSide === side
                            ? "bg-card text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {side}
                      </button>
                    ))}
                  </div>
                </div>
                {bookLoading ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">Loading opening tree...</div>
                ) : bookMoves.length === 0 ? (
                  <div className="py-6 text-center text-xs text-muted-foreground">
                    No indexed games reached this position as {bookSide}.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {bookMoves.map((m) => (
                      <button
                        key={m.uci}
                        type="button"
                        onClick={() => handlePlaySan(m.san)}
                        className="w-full text-left p-2 rounded-md border border-border/70 bg-background/60 hover:bg-accent/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-xs text-foreground">{m.san}</span>
                            <span className="text-[10px] text-muted-foreground tabular-nums">
                              {m.games} games ({m.share}%)
                            </span>
                          </div>
                          {m.avgEvalAfterCp !== null && (
                            <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                              {formatEvalScore(m.avgEvalAfterCp, null)}
                            </span>
                          )}
                        </div>
                        <BarBreakdown wins={m.wins} draws={m.draws} losses={m.losses} height={5} />
                        <div className="flex justify-between text-[10px] text-muted-foreground mt-1 tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">{m.winRate}% W</span>
                          <span>
                            {m.wins}W / {m.draws}D / {m.losses}L
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {rightTab === "fen" && (
              <div className="overflow-y-auto flex-1 p-3 space-y-3 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="analysis-fen-input" className="text-[11px] font-semibold text-foreground">
                      FEN
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleCopy("fen", activeFen)}
                      className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {copiedKey === "fen" ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === "fen" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <Input
                      id="analysis-fen-input"
                      value={fenDraft}
                      onChange={(e) => setFenDraft(e.target.value)}
                      className="font-mono text-[11px] h-8"
                      placeholder="Paste FEN..."
                    />
                    <Button variant="outline" size="sm" onClick={handleLoadFen}>
                      Load
                    </Button>
                  </div>
                  {fenError && <p className="text-[11px] text-red-600 dark:text-red-400">{fenError}</p>}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="analysis-pgn-input" className="text-[11px] font-semibold text-foreground">
                      PGN
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleCopy("pgn", pgnDraft || exportedPgn)}
                      className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {copiedKey === "pgn" ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === "pgn" ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <textarea
                    id="analysis-pgn-input"
                    value={pgnDraft}
                    onChange={(e) => setPgnDraft(e.target.value)}
                    rows={5}
                    placeholder="Paste PGN moves or game..."
                    className="w-full rounded-md bg-background border border-border px-2.5 py-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-y"
                  />
                  <div className="flex items-center justify-between gap-2">
                    {pgnError ? (
                      <p className="text-[11px] text-red-600 dark:text-red-400 truncate">{pgnError}</p>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">Paste any PGN to inspect lines</span>
                    )}
                    <Button variant="outline" size="sm" onClick={handleLoadPgn}>
                      Load PGN
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-border/60">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                    Quick Presets
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {STUDY_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const res = loadFen(preset.fen);
                          if (res.ok) {
                            setTree(res.tree);
                            setActiveNodeId(res.tree.rootId);
                            setFenError(null);
                          }
                        }}
                        className="px-2 py-1 rounded-md border border-border bg-background hover:bg-accent text-[10px] font-medium text-foreground/90 cursor-pointer transition-colors"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
